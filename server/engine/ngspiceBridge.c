/*
 * Runs libngspice in its own process and answers one request per stdin line:
 *
 *   command <ngspice command>   runs the command and answers "done" with its status
 *   vectors                     answers one "vector" frame with the name and values of each real
 *                               vector in the current plot, then "done"
 *
 * Every answer is a frame on the original stdout: a 4-byte little-endian payload length, a
 * 1-byte kind, then the payload. libngspice may print to stdout itself, so fd 1 is pointed at
 * stderr and frames go to a private copy of the original stdout.
 */

#include <errno.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#include <ngspice/sharedspice.h>

enum frame_kind {
    frame_output = 1,
    frame_vector = 2,
    frame_done = 4,
    frame_exit = 5,
};

enum {
    frames_buffer_bytes = 65536,
    stdin_buffer_bytes = 4096,
    frame_header_bytes = 5,
    status_frame_bytes = 9,
    inline_vector_buffer_bytes = 512,
};

static FILE *frames;
static char frames_buffer[frames_buffer_bytes];

static void pack_u32(uint8_t *destination, uint32_t value) {
    destination[0] = (uint8_t)value;
    destination[1] = (uint8_t)(value >> 8);
    destination[2] = (uint8_t)(value >> 16);
    destination[3] = (uint8_t)(value >> 24);
}

static void pack_f64(uint8_t *destination, double value) {
    uint64_t bits;

    memcpy(&bits, &value, sizeof bits);

    for (int index = 0; index < 8; index += 1) {
        destination[index] = (uint8_t)(bits >> (8 * index));
    }
}

static void write_frame_header(enum frame_kind kind, uint32_t payload_length) {
    uint8_t header[frame_header_bytes];

    pack_u32(header, payload_length);
    header[4] = (uint8_t)kind;
    fwrite(header, 1, sizeof header, frames);
}

static void write_status_frame(enum frame_kind kind, int status, bool flush) {
    uint8_t frame[status_frame_bytes];

    pack_u32(frame, 4);
    frame[4] = (uint8_t)kind;
    pack_u32(frame + frame_header_bytes, (uint32_t)(int32_t)status);
    fwrite(frame, 1, sizeof frame, frames);

    if (flush || status != 0) {
        fflush(frames);
    }
}

static int on_output(char *text, int identifier, void *user) {
    (void)identifier;
    (void)user;

    uint32_t length = (uint32_t)strlen(text);

    write_frame_header(frame_output, length);
    fwrite(text, 1, length, frames);

    return 0;
}

/* libngspice cannot continue after a controlled exit, so the bridge ends with it. */
static int on_exit(int status, NG_BOOL unload, NG_BOOL quit, int identifier, void *user) {
    (void)unload;
    (void)quit;
    (void)identifier;
    (void)user;

    write_status_frame(frame_exit, status, true);
    _exit(status == 0 ? 0 : 1);
}

static void write_vector_frame(const char *name, const double *values, uint32_t count) {
    uint32_t name_length = (uint32_t)strlen(name);
    uint32_t payload_length = 4 + name_length + 4 + count * 8;
    uint32_t total_length = frame_header_bytes + payload_length;

    if (total_length <= inline_vector_buffer_bytes) {
        uint8_t buffer[inline_vector_buffer_bytes];
        uint32_t offset = 0;

        pack_u32(buffer + offset, payload_length);
        buffer[offset + 4] = (uint8_t)frame_vector;
        offset += frame_header_bytes;

        pack_u32(buffer + offset, name_length);
        offset += 4;

        memcpy(buffer + offset, name, name_length);
        offset += name_length;

        pack_u32(buffer + offset, count);
        offset += 4;

        for (uint32_t index = 0; index < count; index += 1) {
            pack_f64(buffer + offset, values[index]);
            offset += 8;
        }

        fwrite(buffer, 1, offset, frames);
        return;
    }

    uint8_t prefix[frame_header_bytes + 4];
    uint8_t count_bytes[4];
    uint8_t value_bytes[8];

    pack_u32(prefix, payload_length);
    prefix[4] = (uint8_t)frame_vector;
    pack_u32(prefix + frame_header_bytes, name_length);
    fwrite(prefix, 1, sizeof prefix, frames);
    fwrite(name, 1, name_length, frames);

    pack_u32(count_bytes, count);
    fwrite(count_bytes, 1, sizeof count_bytes, frames);

    for (uint32_t index = 0; index < count; index += 1) {
        pack_f64(value_bytes, values[index]);
        fwrite(value_bytes, 1, sizeof value_bytes, frames);
    }
}

static void answer_vectors(bool flush) {
    char *plot = ngSpice_CurPlot();
    char **names = plot == NULL ? NULL : ngSpice_AllVecs(plot);

    for (size_t index = 0; names != NULL && names[index] != NULL; index += 1) {
        pvector_info vector = ngGet_Vec_Info(names[index]);

        if (vector != NULL && vector->v_realdata != NULL) {
            write_vector_frame(names[index], vector->v_realdata, (uint32_t)vector->v_length);
        }
    }

    write_status_frame(frame_done, 0, flush);
}

static void answer_request(char *line, bool flush) {
    static const char command_prefix[] = "command ";

    if (strncmp(line, command_prefix, sizeof command_prefix - 1) == 0) {
        write_status_frame(frame_done, ngSpice_Command(line + sizeof command_prefix - 1), flush);
    } else if (strcmp(line, "vectors") == 0) {
        answer_vectors(flush);
    } else {
        write_status_frame(frame_done, -1, true);
    }
}

static bool append_line_bytes(char **line, size_t *length, size_t *capacity, const char *chunk, size_t count) {
    size_t needed = *length + count + 1;

    if (needed > *capacity) {
        size_t next_capacity = *capacity == 0 ? 256 : *capacity * 2;

        while (next_capacity < needed) {
            next_capacity *= 2;
        }

        char *resized = realloc(*line, next_capacity);

        if (resized == NULL) {
            return false;
        }

        *line = resized;
        *capacity = next_capacity;
    }

    memcpy(*line + *length, chunk, count);
    *length += count;
    (*line)[*length] = '\0';

    return true;
}

int main(void) {
    int frames_descriptor = dup(STDOUT_FILENO);

    if (frames_descriptor < 0) {
        perror("ngspice-bridge: cannot copy stdout for frames");
        return 2;
    }

    if (dup2(STDERR_FILENO, STDOUT_FILENO) < 0) {
        perror("ngspice-bridge: cannot point stdout at stderr");
        return 2;
    }

    frames = fdopen(frames_descriptor, "wb");

    if (frames == NULL) {
        perror("ngspice-bridge: cannot open the frames stream");
        return 2;
    }

    setvbuf(frames, frames_buffer, _IOFBF, sizeof frames_buffer);

    ngSpice_Init(on_output, NULL, on_exit, NULL, NULL, NULL, NULL);

    char read_buffer[stdin_buffer_bytes];
    char *line = NULL;
    size_t line_length = 0;
    size_t line_capacity = 0;

    for (;;) {
        ssize_t bytes_read = read(STDIN_FILENO, read_buffer, sizeof read_buffer);

        if (bytes_read < 0) {
            if (errno == EINTR) {
                continue;
            }

            perror("ngspice-bridge: cannot read stdin");
            free(line);
            return 2;
        }

        if (bytes_read == 0) {
            if (line_length > 0) {
                answer_request(line, true);
            }

            break;
        }

        size_t position = 0;
        size_t available = (size_t)bytes_read;

        while (position < available) {
            char *newline = memchr(read_buffer + position, '\n', available - position);

            if (newline == NULL) {
                if (!append_line_bytes(&line, &line_length, &line_capacity, read_buffer + position, available - position)) {
                    perror("ngspice-bridge: cannot grow input line");
                    free(line);
                    return 2;
                }

                position = available;
                break;
            }

            size_t piece_length = (size_t)(newline - (read_buffer + position));

            if (!append_line_bytes(&line, &line_length, &line_capacity, read_buffer + position, piece_length)) {
                perror("ngspice-bridge: cannot grow input line");
                free(line);
                return 2;
            }

            position += piece_length + 1;

            bool has_more_complete_lines =
                position < available && memchr(read_buffer + position, '\n', available - position) != NULL;

            answer_request(line, !has_more_complete_lines);
            line_length = 0;
        }
    }

    fflush(frames);
    free(line);

    return 0;
}
