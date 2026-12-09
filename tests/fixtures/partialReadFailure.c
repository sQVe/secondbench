#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>

int main(int argument_count, char *arguments[]) {
    if (argument_count < 2) {
        fprintf(stderr, "partial-read-failure: missing executable\n");
        return 2;
    }

    int input_descriptors[2];

    if (pipe(input_descriptors) < 0) {
        perror("partial-read-failure: cannot create stdin pipe");
        return 2;
    }

    int descriptor_flags = fcntl(input_descriptors[0], F_GETFL);

    if (descriptor_flags < 0) {
        perror("partial-read-failure: cannot read stdin flags");
        return 2;
    }

    if (fcntl(input_descriptors[0], F_SETFL, descriptor_flags | O_NONBLOCK) < 0) {
        perror("partial-read-failure: cannot set stdin non-blocking");
        return 2;
    }

    const char request[] = "command quit";
    ssize_t written = write(input_descriptors[1], request, sizeof request - 1);

    if (written != sizeof request - 1) {
        perror("partial-read-failure: cannot write partial request");
        return 2;
    }

    pid_t child = fork();

    if (child < 0) {
        perror("partial-read-failure: cannot fork");
        return 2;
    }

    if (child == 0) {
        close(input_descriptors[1]);

        if (dup2(input_descriptors[0], STDIN_FILENO) < 0) {
            perror("partial-read-failure: cannot set bridge stdin");
            _exit(2);
        }

        close(input_descriptors[0]);
        execv(arguments[1], &arguments[1]);
        perror("partial-read-failure: cannot start bridge");
        _exit(127);
    }

    close(input_descriptors[0]);

    int status;

    if (waitpid(child, &status, 0) < 0) {
        perror("partial-read-failure: cannot wait for bridge");
        close(input_descriptors[1]);
        return 2;
    }

    close(input_descriptors[1]);

    if (WIFEXITED(status)) {
        return WEXITSTATUS(status);
    }

    if (WIFSIGNALED(status)) {
        return 128 + WTERMSIG(status);
    }

    errno = ECHILD;
    perror("partial-read-failure: bridge did not exit");
    return 127;
}
