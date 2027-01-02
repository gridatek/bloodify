// The slug example in Go: slug [--lower] < text
package main

import (
	"fmt"
	"io"
	"os"
	"regexp"
	"strings"
)

func main() {
	args := os.Args[1:]
	for _, arg := range args {
		if arg != "--lower" {
			fmt.Fprintf(os.Stderr, "slug: unknown option: %s\n", arg)
			os.Exit(2)
		}
	}
	text, err := io.ReadAll(os.Stdin)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(3)
	}
	slug := strings.Join(regexp.MustCompile(`[A-Za-z0-9]+`).FindAllString(string(text), -1), "-")
	if slug == "" {
		fmt.Fprintln(os.Stderr, "slug: empty result")
		os.Exit(1)
	}
	if len(args) > 0 {
		slug = strings.ToLower(slug)
	}
	fmt.Println(slug)
}
