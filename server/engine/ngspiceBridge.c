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
};

struct line_buffer {
    char *data;
    size_t length;
    size_t capacity;
};

static FILE *frames;
static char frames_buffer[frames_buffer_bytes];

static void pack_u32(uint8_t *destination, uint32_t value) {
    destination[0] = (uint8_t)value;
    destination[1] = (uint8_t)(value >> 8);
    destination[2] = (uint8_t)(value >> 16);
    destination[3] = (uint8_t)(value >> 24);
}

static void write_u32(uint32_t value) {
    uint8_t bytes[4];

    pack_u32(bytes, value);
    fwrite(bytes, 1, sizeof bytes, frames);
}

static void write_f64(double value) {
    uint64_t bits;
    uint8_t bytes[8];

    memcpy(&bits, &value, sizeof bits);

    for (int index = 0; index < 8; index += 1) {
        bytes[index] = (uint8_t)(bits >> (8 * index));
    }

    fwrite(bytes, 1, sizeof bytes, frames);
}

static void write_frame_header(enum frame_kind kind, uint32_t payload_length) {
    uint8_t header[frame_header_bytes];

    pack_u32(header, payload_length);
    header[4] = (uint8_t)kind;
    fwrite(header, 1, sizeof header, frames);
}

static void write_status_frame(enum frame_kind kind, int status) {
    write_frame_header(kind, 4);
    write_u32((uint32_t)(int32_t)status);

    if (status != 0) {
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

    write_status_frame(frame_exit, status);
    fflush(frames);
    _exit(status == 0 ? 0 : 1);
}

static void write_vector_frame(const char *name, const double *values, uint32_t count) {
    uint32_t name_length = (uint32_t)strlen(name);

    write_frame_header(frame_vector, 4 + name_length + 4 + count * 8);
    write_u32(name_length);
    fwrite(name, 1, name_length, frames);
    write_u32(count);

    for (uint32_t index = 0; index < count; index += 1) {
        write_f64(values[index]);
    }
}

static void answer_vectors(void) {
    char *plot = ngSpice_CurPlot();
    char **names = plot == NULL ? NULL : ngSpice_AllVecs(plot);

    for (size_t index = 0; names != NULL && names[index] != NULL; index += 1) {
        pvector_info vector = ngGet_Vec_Info(names[index]);

        if (vector != NULL && vector->v_realdata != NULL) {
            write_vector_frame(names[index], vector->v_realdata, (uint32_t)vector->v_length);
        }
    }

    write_status_frame(frame_done, 0);
}

static void answer_request(char *line) {
    static const char command_prefix[] = "command ";

    if (strncmp(line, command_prefix, sizeof command_prefix - 1) == 0) {
        write_status_frame(frame_done, ngSpice_Command(line + sizeof command_prefix - 1));
    } else if (strcmp(line, "vectors") == 0) {
        answer_vectors();
    } else {
        write_status_frame(frame_done, -1);
    }
}

static bool append_line_bytes(struct line_buffer *line, const char *chunk, size_t count) {
    size_t needed = line->length + count + 1;

    if (needed > line->capacity) {
        size_t next_capacity = line->capacity == 0 ? 256 : line->capacity * 2;

        while (next_capacity < needed) {
            next_capacity *= 2;
        }

        char *resized = realloc(line->data, next_capacity);

        if (resized == NULL) {
            return false;
        }

        line->data = resized;
        line->capacity = next_capacity;
    }

    memcpy(line->data + line->length, chunk, count);
    line->length += count;
    line->data[line->length] = '\0';

    return true;
}

static bool process_stdin_chunk(struct line_buffer *line, const char *chunk, size_t available) {
    size_t position = 0;

    while (position < available) {
        const char *newline = memchr(chunk + position, '\n', available - position);

        if (newline == NULL) {
            return append_line_bytes(line, chunk + position, available - position);
        }

        size_t piece_length = (size_t)(newline - (chunk + position));

        if (!append_line_bytes(line, chunk + position, piece_length)) {
            return false;
        }

        answer_request(line->data);
        line->length = 0;
        position += piece_length + 1;
    }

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
    struct line_buffer line = { NULL, 0, 0 };

    for (;;) {
        fflush(frames);

        ssize_t bytes_read = read(STDIN_FILENO, read_buffer, sizeof read_buffer);

        if (bytes_read < 0) {
            if (errno == EINTR) {
                continue;
            }

            perror("ngspice-bridge: cannot read stdin");
            free(line.data);
            return 2;
        }

        if (bytes_read == 0) {
            if (line.length > 0) {
                answer_request(line.data);
                fflush(frames);
            }

            break;
        }

        if (!process_stdin_chunk(&line, read_buffer, (size_t)bytes_read)) {
            perror("ngspice-bridge: cannot grow input line");
            free(line.data);
            return 2;
        }
    }

    free(line.data);

    return 0;
}
