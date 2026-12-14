# NJDesigns — Portfolio

Personal portfolio of Narendra Jamjuru, hosted on Vercel.

- Visitors see published projects and the **My Journey** page.
- The owner signs in (footer → **Owner sign in**) to add, edit and publish projects, upload images / videos / PDFs, and edit the Journey.
- Content is saved to **Vercel Blob**, so everyone who opens the link sees it.

## Folder

| Path | What it is |
|---|---|
| `index.html` | The website |
| `js/storage.js` | Saves data (Vercel online, or this browser when opened as a file) |
| `js/blob-client.js` | Upload helper for Vercel Blob (bundled, don't edit) |
| `api/` | Small server functions: sign-in, save data, upload, delete |
| `package.json` | Tells Vercel to install `@vercel/blob` |

## One-time setup on Vercel

1. Put this folder in a GitHub repository.
2. On vercel.com: **Add New → Project → Import** the repository → **Deploy** (no settings to change).
3. In the project: **Storage → Create → Blob**, choose **Public** access, then **Connect** it to this project.
   This adds `BLOB_READ_WRITE_TOKEN` automatically.
4. **Settings → Environment Variables** → add `ADMIN_PASSWORD` = a strong password only you know.
5. **Deployments → ⋯ → Redeploy** so the new settings take effect.
6. Open your site, scroll to the footer, click **Owner sign in**, and enter your password.

## Good to know

- Free Hobby plan: 1 GB of file storage and a monthly allowance of uploads and saves. Compress videos, or host long videos on YouTube/Vimeo and add the link.
- Changes appear for visitors within about a minute.
- Opening `index.html` by double-clicking it uses this browser's own storage only (handy for trying things out).
- To change your password, edit `ADMIN_PASSWORD` on Vercel and redeploy; you'll be signed out everywhere.
