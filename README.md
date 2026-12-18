# AUCETS monitor: demo dashboard

Offline replay of recorded clips with their analytics, by CONVSYS (Pvt) Ltd.

- `index.html`: start page, opens `dashboard/index.v2.html`
- `dashboard/`: the dashboard (`index.v2.html` primary, `index.html` fallback)
- `data/`: one folder per clip (`video.mp4`, `events.json`, `tracks.json`; road1 also `plates.json` and plate crops), listed in `data/index.json`
- `api/send-report.js`: Vercel function behind the **Email report** button. It runs every clip's analytics to the end and emails an HTML report through Resend. `GET /api/send-report?preview=1` shows the report without sending.

## Deploy

```
npx vercel deploy --prod
```

## Environment variables (Vercel project settings)

| Name | Value |
|---|---|
| `RESEND_API_KEY` | Resend API key (`re_...`) |
| `REPORT_FROM` | Sender, e.g. `Convsys Pvt Ltd. <reports@your-domain.com>`; the domain must be verified in Resend (until then `onboarding@resend.dev`) |
| `REPORT_TO` | Recipients, comma separated (without a verified domain, only the Resend account's own email) |
| `REPORT_PASSCODE` | Optional. If set, the button asks for it before sending |

Never commit these values; `.env*` files are ignored.

## Run locally

```
py -m http.server 8000
```

Then open http://localhost:8000/dashboard/index.v2.html. The email button only works on the deployed site.
