// The slug example in Rust: slug [--lower] < text
use std::io::{self, Read};
use std::process::exit;

fn main() -> io::Result<()> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(arg) = args.iter().find(|arg| *arg != "--lower") {
        eprintln!("slug: unknown option: {arg}");
        exit(2);
    }
    let mut text = Vec::new();
    io::stdin().read_to_end(&mut text)?;

    let words: Vec<String> = text
        .split(|byte| !byte.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(|word| String::from_utf8_lossy(word).into_owned())
        .collect();
    let slug = words.join("-");
    if slug.is_empty() {
        eprintln!("slug: empty result");
        exit(1);
    }
    println!("{}", if args.is_empty() { slug } else { slug.to_ascii_lowercase() });
    Ok(())
}
