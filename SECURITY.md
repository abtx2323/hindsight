# Security

The Hindsight playground is a static web page, and the command line tool runs programs on your own machine. Neither has a server, accounts or analytics.

## Reporting a vulnerability

Please report security problems privately. If this repository's **Security** tab shows **Report a vulnerability**, use that. If it doesn't, open an issue asking for a private contact, without describing the problem.

## What the page does and doesn't do

- **Network.** It loads only its own files from this site. A Content Security Policy enforces this: scripts, workers, styles and fonts only from this site, no connections from scripts, no plugins, no forms, no `<base>` changes.
- **Programs.** Hindsight programs are interpreted. They are never turned into JavaScript, and the language has no way to reach files, the network or the page.
- **What you type.** Your inputs and edits are kept in your browser's local storage so they survive a reload. They are never sent anywhere. "Undo changes" removes an edited program, and clearing the site's data removes everything.
- **Page content.** Programs and their output are only ever added to the page as plain text, never as HTML.

## The command line tool

It reads the program file you name and writes to the terminal. A program can use a lot of processor time and memory, because the puzzles it describes can be hard. There are built-in limits on steps and circuit size, and `--time=<seconds>` stops a search that takes too long.

## Known limits

- GitHub Pages can't send custom HTTP headers, so the policy is set with a `<meta>` tag. That tag can't stop other sites from embedding the page in a frame. The page has no logins or actions worth hijacking, so this is accepted.
- GitHub can see the IP address of each visitor, as any web host can. It can't see what they write.
