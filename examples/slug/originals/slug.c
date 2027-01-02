/* The slug example in C: slug [--lower] < text */
#include <stdbool.h>
#include <stdio.h>
#include <string.h>

int main(int argc, char **argv) {
    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--lower") != 0) {
            fprintf(stderr, "slug: unknown option: %s\n", argv[i]);
            return 2;
        }
    }
    bool lower = argc > 1, gap = false, any = false;
    for (int c; (c = getchar()) != EOF;) {
        bool upper = c >= 'A' && c <= 'Z';
        if (!upper && !(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9')) {
            gap = true;
            continue;
        }
        if (gap && any) putchar('-');
        gap = false;
        any = true;
        putchar(upper && lower ? c + 32 : c);
    }
    if (!any) {
        fputs("slug: empty result\n", stderr);
        return 1;
    }
    putchar('\n');
    return 0;
}
