# Critical Mischief

The CM■. festive site: a 3D toy that shakes the logo into a new seasonal look with each click. Visitors can upload their own looks, which go live once approved at `/admin`.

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

## The list of looks

The server keeps one list of every look on the site: the ones built into the site (Glass, Snowball, Fir tree and
the rest) and the approved uploads. At `/admin` you can rename any look, change its credit, move it earlier or later,
and take it off the site or put it back. The site opens on the first look in the list.

The built-in looks' code is still in `public/index.html`, so they can't be deleted, only taken down. Their pictures are
in `public/thumbs`. To add a new built-in look, add it to `BUILTINS` in `server.js`: the server adds it to the end of
the list on its next start. `/?look=fir` opens the site on a given look.

## How uploaded looks work

- Each upload is a complete HTML page, made from `public/starter.html`. It is shown in a sandboxed frame, so it can't
  touch the site, its cookies or the admin, even when opened directly at `/v/<id>`.
- It can load libraries from jsDelivr, cdnjs, unpkg and Google Fonts. Everything else is blocked (`CDNS` in `server.js`).
- The looks flow into one another: when an uploaded look is done, it calls `nextLook()` from the starter (which sends
  the site the message `cm:next`), and the site moves on to the next look. A look with several stages calls it on the
  click after its last stage, instead of starting over. One that never calls it stays until the visitor presses
  "Next look".
- To put up a new version of an uploaded look, open it at `/admin` and use Replace file. It keeps its name, credit,
  place and menu picture.
- The menu picture is taken from the preview when the visitor submits.
- Limits: 6 MB a file, 10 uploads an hour per visitor, 100 waiting for approval at once.

## Files

- `server.js`: the whole server
- `public/index.html`: the site and the built-in looks' code
- `public/thumbs`, `public/icons`: the built-in looks' pictures, and the favicon
- `public/community.js`, `community.css`: uploaded looks and the Make your own panel
- `admin/`: the approval page
