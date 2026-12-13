/*
 * Reports what a process can reach, one fact per line, so a test can run it in place of the bridge.
 *
 *   sandboxProbe <file>
 *
 *   read <ok|blocked>        whether <file> opens for reading
 *   interface <name>         one line per network interface
 *   userns <ok|blocked>      whether a new user namespace can be created
 *   scratch <mebibytes>      how many MiB fit in /tmp before a write fails, up to a limit
 */
#define _GNU_SOURCE
#include <fcntl.h>
#include <net/if.h>
#include <sched.h>
#include <stdio.h>
#include <string.h>
#include <unistd.h>

enum { mebibyte = 1024 * 1024, scratch_limit_mebibytes = 256 };

static void report_read(const char *file) {
    int descriptor = open(file, O_RDONLY);

    printf("read %s\n", descriptor >= 0 ? "ok" : "blocked");

    if (descriptor >= 0) {
        close(descriptor);
    }
}

static void report_interfaces(void) {
    struct if_nameindex *interfaces = if_nameindex();

    if (interfaces == NULL) {
        return;
    }

    for (struct if_nameindex *entry = interfaces; entry->if_index != 0; entry++) {
        printf("interface %s\n", entry->if_name);
    }

    if_freenameindex(interfaces);
}

static void report_user_namespace(void) {
    printf("userns %s\n", unshare(CLONE_NEWUSER) == 0 ? "ok" : "blocked");
}

static void report_scratch(void) {
    static char chunk[mebibyte];
    int descriptor = open("/tmp/fill", O_WRONLY | O_CREAT | O_TRUNC, 0600);
    int written = 0;

    if (descriptor < 0) {
        printf("scratch 0\n");
        return;
    }

    memset(chunk, 1, sizeof chunk);

    while (written < scratch_limit_mebibytes && write(descriptor, chunk, sizeof chunk) == mebibyte) {
        written++;
    }

    close(descriptor);
    unlink("/tmp/fill");
    printf("scratch %d\n", written);
}

int main(int argc, char **argv) {
    if (argc != 2) {
        fprintf(stderr, "usage: sandboxProbe <file>\n");
        return 2;
    }

    report_read(argv[1]);
    report_interfaces();
    report_user_namespace();
    report_scratch();
    fflush(stdout);

    return 0;
}
