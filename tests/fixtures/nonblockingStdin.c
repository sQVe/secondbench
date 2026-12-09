#include <fcntl.h>
#include <stdio.h>
#include <unistd.h>

int main(int argument_count, char *arguments[]) {
    if (argument_count < 2) {
        fprintf(stderr, "nonblocking-stdin: missing executable\n");
        return 2;
    }

    int descriptor_flags = fcntl(STDIN_FILENO, F_GETFL);

    if (descriptor_flags < 0) {
        perror("nonblocking-stdin: cannot read stdin flags");
        return 2;
    }

    if (fcntl(STDIN_FILENO, F_SETFL, descriptor_flags | O_NONBLOCK) < 0) {
        perror("nonblocking-stdin: cannot set stdin non-blocking");
        return 2;
    }

    execv(arguments[1], &arguments[1]);

    perror("nonblocking-stdin: cannot start executable");
    return 127;
}
