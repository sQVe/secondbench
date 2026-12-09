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

static FILE *frames;

static void write_u32(uint32_t value) {
    uint8_t bytes[4] = {
        (uint8_t)value,
        (uint8_t)(value >> 8),
        (uint8_t)(value >> 16),
        (uint8_t)(value >> 24),
    };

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
    uint8_t kind_byte = (uint8_t)kind;

    write_u32(payload_length);
    fwrite(&kind_byte, 1, 1, frames);
}

static void write_status_frame(enum frame_kind kind, int status) {
    write_frame_header(kind, 4);
    write_u32((uint32_t)(int32_t)status);
    fflush(frames);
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

    ngSpice_Init(on_output, NULL, on_exit, NULL, NULL, NULL, NULL);

    char *line = NULL;
    size_t capacity = 0;
    for (;;) {
        ssize_t length = getline(&line, &capacity, stdin);
        bool input_read_failed = ferror(stdin);
        bool reached_end_of_input = length < 0 && feof(stdin);

        if (length < 0 && !reached_end_of_input) {
            input_read_failed = true;
        }

        if (input_read_failed) {
            perror("ngspice-bridge: cannot read stdin");
            free(line);
            return 2;
        }

        if (reached_end_of_input) {
            break;
        }

        if (line[length - 1] == '\n') {
            line[length - 1] = '\0';
        }

        answer_request(line);
    }

    free(line);

    return 0;
}
