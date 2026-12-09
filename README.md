# Jj. read

A small offline-first PDF reader in the jotjot style. Open PDFs, read them as pages or as flat text (your choice of font, size, spacing and colour), and highlight and take notes. It all works offline and syncs between devices through Supabase.

## Setup (once)
1. **Supabase**: in the jotjot project, open the SQL editor and run `supabase/schema.sql`. It creates the `read_docs` and `read_highlights` tables and a private `read-pdfs` storage bucket, and every row is locked to its owner.
2. **Config**: put jotjot's project URL and anon key in `config.js`.
3. **Vercel**: import this repo as a new project. Choose framework preset "Other" with no build command; it's plain static files.

## Use
- On iPhone, open the site in Safari, then Share → Add to Home Screen. On Android or desktop, use the browser's Install option.
- PDFs you add or open stay on that device for offline reading. "keep all offline" downloads every PDF to the current device.
- Changes made offline wait in a queue and sync the next time you're online and signed in.

## Updating
Bump `VERSION` in `sw.js` whenever you deploy, so installed copies pick up the new files.
