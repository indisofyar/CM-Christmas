# Critical Mischief

The CM■. Christmas site. Visitors can upload their own looks, which go live once approved at `/admin`.

## Run it locally

Needs Node 22 or newer. There is nothing to install.

    cp .env.example .env     # then set ADMIN_PASSWORD
    npm run dev              # http://localhost:3000, admin at /admin
    npm test

## Deploy on Railway

1. New project, deploy from this GitHub repo.
2. In the service's Variables, set `ADMIN_PASSWORD` to something long.
3. Attach a volume to the service, with `/data` as the mount path. Uploads are stored there. **Without it, every
   upload is lost on the next deploy** (the admin page shows a warning if it's missing).
4. In Settings, Networking, generate a domain.

Keep the service at one replica: uploads are stored as files on the volume.

## How uploaded looks work

- Each upload is a complete HTML page, made from `public/starter.html`. It is shown in a sandboxed frame, so it can't
  touch the site, its cookies or the admin, even when opened directly at `/v/<id>`.
- It can load libraries from jsDelivr, cdnjs, unpkg and Google Fonts. Everything else is blocked (`CDNS` in `server.js`).
- The menu picture is taken from the preview when the visitor submits.
- Limits: 6 MB a file, 10 uploads an hour per visitor, 100 waiting for approval at once.

## Files

- `server.js`: the whole server
- `public/index.html`: the site and the built-in looks
- `public/community.js`, `community.css`: uploaded looks and the Make your own panel
- `admin/`: the approval page
