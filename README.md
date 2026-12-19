# Tuition Room

A small teacher–student web application with an expandable live whiteboard above the chat, library, assignments, and MCQ panels. Built with Flask and plain JavaScript without a frontend build step.

## Start locally (Windows)

Requires Python 3.13+ and a current Chrome, Edge, Firefox, or Safari browser.

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python app.py
```

Open **http://127.0.0.1:5000**. SQLite saves data in `instance/tuition.sqlite`. Keep this file to preserve your local accounts, chats, documents, tasks, and results. The development server is for your own computer; use Render/Gunicorn for public hosting.

You can also run `./start.ps1` in PowerShell to install dependencies and start the app.

For macOS/Linux, replace `.\.venv\Scripts\python` with `.venv/bin/python`.

Optional: copy `.env.example` to `.env`, generate a stable secret with `python -c "import secrets; print(secrets.token_hex(32))"`, and set `SECRET_KEY`. Without a stable local secret, restarting the server signs users out but does not delete their data. Never commit `.env` or share its contents.

## Use the app

1. Sign up as a **teacher**, then create a classroom.
2. Choose **Invite students** and privately share the single four-digit passkey. A leading zero counts. A teacher can review requests here or from the notification bell. Confirm the student's identity before approving. Display names and email addresses are self-reported.
3. Students sign up, choose **Join classroom**, and enter the four digits. The classroom opens after teacher approval. Future sign-ins restore access automatically. Use separate browser profiles for the two roles.
4. Teachers can type directly on the **Whiteboard** or choose **Draw** to use a pen, change colors, erase or undo strokes. Students see the encrypted notes and drawing while their classroom tab is visible and unlocked. Updates usually appear in about a second. The board saves up to 10,000 characters and a sketch of up to 800 strokes or 24,000 points. **Clear drawing** preserves the typed notes. Hiding a sketch on the teacher's screen leaves it visible to students.
   Chat in the default conversation or click **New chat** to create another named classroom conversation. All threads and messages remain saved. Use **Load older messages** to read older history.
5. Upload PDF, DOCX, TXT, or Markdown documents. Files and their names are encrypted before upload and stored in the database. For a library PDF select **PDF options**. Select **Download PDF** first, then **View PDF**. The same two steps appear for assignment PDFs and submitted PDF solutions. The browser starts saving a decrypted copy on your device. Keep that copy private, especially on a shared device. The app can detect the download request but cannot verify whether the browser finished saving. It uses the same decrypted bytes for the preview. Library PDFs open beside the library or below it on mobile. Use **Full view** for a larger page, **Restore** or Escape to return, and **Summary & file** for summaries or repeat downloads. A password-protected PDF requires the file’s own password to view. The password stays in the browser.
6. Under **Assignments**, teachers choose **Add task** and enter a title and due date. They can write instructions, attach a worksheet, or do both. Students choose **Add solution**, type an answer or select a document, then choose **Submit solution**. Both fields can be used together. Each file can be a PDF, DOCX, TXT or Markdown document up to 2 MB.
   - **✓ Submitted** appears when the solution has been saved. It indicates receipt only. A replacement overwrites the previous text and file.
   - The teacher sees a submission count and can choose **Manage** to see each student's status and open their work. The assignment gets a class-wide tick once every enrolled student has submitted. Students see only their own work.
   - Teachers also manage MCQ tests. Students can take each test once. The server calculates scores and locks test editing after the first attempt.
7. Each panel has an expand button. Escape restores its normal size. The layout also works on mobile.
8. **To-do** combines the current classroom's assignments and tests. A student submission or attempt moves the item to **Completed**. For teachers, completion means all current students have submitted.
9. The bell shows the latest 50 notifications across your classrooms. Open an alert to visit the chat, assignment or test. Students receive updates when teachers post or edit work. Teachers receive submission alerts. The app checks while open and visible, with no device permissions or background push. Notification records contain names, titles and timestamps. Message and solution contents stay encrypted.

## Deploy on Render's free plan

Use **one free Render web service plus an external PostgreSQL database**, such as a Neon Free project. Render's free web service filesystem is temporary, so SQLite must not be used there. The application refuses to start in production without PostgreSQL and a strong secret.

1. Create a private or public GitHub repository and push this project. Exclude `.env`, `.venv`, `instance`, and test artifacts (already in `.gitignore`). No credentials are included in this project.
2. Create a free PostgreSQL project at [Neon](https://neon.com/docs/introduction/plans). Copy its **pooled connection string**, including `sslmode=require`. Keep it private. Neon also has plan quotas; monitor storage and transfer.
3. In [Render](https://dashboard.render.com/), choose **New → Blueprint**, connect the repository, and select this project's `render.yaml`.
4. Supply `DATABASE_URL` when prompted. Render generates `SECRET_KEY` automatically. Keep `PRODUCTION=1`.
5. Deploy. The build installs Python dependencies, and Gunicorn starts the app. Database tables are created automatically. Open the resulting `https://…onrender.com` URL.

Alternatively create a **Web Service** manually with:

| Setting | Value |
| --- | --- |
| Runtime | Python |
| Instance | Free |
| Build command | `pip install -r requirements.txt` |
| Start command | `gunicorn app:app --workers 1 --threads 4 --timeout 60 --bind 0.0.0.0:$PORT` |
| Health check | `/health` |
| `PYTHON_VERSION` | `3.13.4` |
| `PRODUCTION` | `1` |
| `SECRET_KEY` | A random secret of at least 32 characters |
| `DATABASE_URL` | Your PostgreSQL connection string with SSL enabled |

All uploaded ciphertext is kept in PostgreSQL, not the web service filesystem. Restarts and redeploys preserve data as long as the database is retained. Back up PostgreSQL regularly using your provider's tools or `pg_dump`; test restoration. Keep any original invitation backups private.

[Render free services](https://render.com/docs/free) sleep after 15 minutes without inbound activity, and waking can take about a minute. Free Render PostgreSQL databases expire after 30 days, which is why an external database is recommended. Free hosting is suitable for a small pilot/hobby classroom, not an uptime guarantee. Provider quotas and terms can change. Nothing has been published to a hosting account by this project setup.

## Document summaries

**Private basic summary** works without an API key or paid AI. PDF and DOCX text extraction and sentence selection happen in the browser. It is an extractive summary, not generative AI. Scanned/image-only PDFs need OCR before upload. Extraction is limited to the first 100 PDF pages / 100,000 characters to keep browser work bounded.

For **AI study notes**, add these environment variables in Render and redeploy:

```text
GEMINI_API_KEY=your-key-from-Google-AI-Studio
GEMINI_MODEL=gemini-2.5-flash
```

Choose a model currently available to your account; the model is configurable because availability changes. See [Gemini documentation](https://ai.google.dev/gemini-api/docs/text-generation). API availability, eligibility, rate limits, and charges depend on your Google account and selected model; AI usage is not guaranteed free.

Before each AI request, the user must explicitly select the disclosure checkbox. Up to 30,000 characters of decrypted text are then sent through the application server to Google Gemini. This deliberately leaves the end-to-end encrypted boundary for that request. The app does not save plaintext or summaries to the database. Google processes the text under its applicable API terms. If the API is unavailable, the private basic summary remains available.

## Security boundaries

No software can be guaranteed unhackable. This is a working small-classroom application, **not an independently audited security product**.

| Data | Protection |
| --- | --- |
| Whiteboard text, drawings and chat message bodies | Browser AES-256-GCM encryption with classroom key |
| Uploaded documents and filenames, including assignment worksheets | Browser AES-256-GCM encryption with classroom key |
| Student response text and attached submission files | Browser AES-256-GCM encryption with classroom key; server restricts access to student and teacher |
| Account names, email, classroom and thread names, membership, timestamps | Server-side records, protected in transit by HTTPS |
| Assignment text, test questions and answer keys, scores | Server-side records and role/membership checks; HTTPS in transit |
| Passwords | Werkzeug scrypt password hashing |
| Optional AI summary text | Decrypted and shared with application server and Gemini with explicit consent |

The four-digit passkey identifies a join request. The server limits attempts and requires teacher approval before admitting new students. There are at most 10,000 active classroom passkeys. The server knows them. Each classroom still uses a separate, random 256-bit AES-GCM key. The browser encrypts that key for each approved account using Web Crypto RSA-OAEP with SHA-256. The database stores the wrapped keys, public keys and encrypted account private keys. Sign-in uses PBKDF2-SHA-256 with 600,000 iterations and an email-based salt to derive separate login and vault secrets. The server hashes the login credential. Unlocked private keys are kept in the browser tab's session storage and cleared on sign-out. A lost password can prevent access to saved data. There is no password recovery.

**Existing classrooms** — Sign in with the original password. On the first upgrade, the previous password is verified and the account is converted. A teacher with the old classroom still unlocked in that tab upgrades automatically. Otherwise import the original invitation text file once or paste its private key. Keep this file until you have verified access after signing back in. The invitation is read locally. The previous code is retired. Students can request access using the new four digits. Old encrypted material cannot be recovered without the original key. Existing memberships are preserved.

This is **shared classroom-key encryption**, not separate per-recipient encryption. Any trusted member who has both the key and ciphertext can decrypt it. Server access controls hide submissions from other students, but the shared key is not cryptographic isolation between students. There is no automatic key rotation, member revocation, forward secrecy, or verified sender signature. A compromised browser, malicious extension, compromised application delivery, or a member sharing the key can compromise confidentiality. Use a new classroom/key if an invitation is exposed.

Additional measures: HttpOnly/SameSite cookies, Secure cookies and HSTS in production, eight-hour sessions, CSRF tokens, content security policy, escaped user content, role checks on the server, classroom membership checks, hidden MCQ answer keys for students, request throttles, 2 MB file limit, and a 50 MB shared-document quota per classroom. The 50 MB quota does not include submission attachments; monitor total database usage. Browser camera/microphone/location/payment permissions are disabled. No notification or clipboard permissions are requested. The normal file picker is used only when you choose to upload.

Limits to plan for: signup is self-service; there is no email verification, password reset, MFA, teacher identity verification, account deletion UI, or administrator moderation console. Teacher signup grants control only over that teacher's own classrooms. Rate limits use process memory and reset on restart; keep one Gunicorn worker as configured. Before expanding beyond trusted small groups, add centralized rate limiting, verified enrollment, retention/deletion controls, database migrations, and an independent security review.

## Validation

```powershell
.\.venv\Scripts\python -m pytest -q
```

The API tests cover membership/role enforcement, CSRF, persistence after restarting the app, chat pagination, encrypted document storage, submission privacy, quiz answer-key filtering, score calculation, duplicate attempts, and AI consent.

Optional browser smoke test (requires installed Chrome):

```powershell
.\.venv\Scripts\python -m pip install playwright
.\.venv\Scripts\python tests/browser_smoke.py
```

It uses an isolated temporary database and screenshots in `test-artifacts/`. It exercises both roles through the UI, encrypted upload/download, private summaries, saved conversations, assignment submission, MCQs, panel expansion, and mobile layout. No test accounts are added to your normal app database.

The browser checks cover TXT, PDF, and DOCX summaries. AI success/error paths are tested with mocked provider responses; a real Gemini request and a live PostgreSQL/Render deployment require your account credentials and have not been run here.

PDF.js 5.4.624 (compatibility build with local fonts, character maps, image decoders and color profile) and Mammoth 1.11.0 are vendored under `static/vendor` with their licenses; no browser CDN access or Node build is needed. Keep Python dependencies and vendored libraries updated. Database schema changes after this initial release require a planned migration; `create_all()` does not migrate existing columns.
