# Adarsh Billing — Backup PC (Disaster Recovery)

The cloud (Supabase + GitHub) stays the main system. This Windows PC keeps a copy of everything
(app code, database, staff logins, item photos) every night at 11:45 PM. If the cloud goes down,
one double-click turns this PC into the server, and the staff phones switch to it.

## One-time setup (about 1 hour, mostly downloads)

1. **Install 3 programs** (click Next → Next → Finish on each, then restart the PC):
   - Git for Windows: https://git-scm.com/download/win
   - Node.js LTS: https://nodejs.org/en/download
   - Docker Desktop: https://www.docker.com/products/docker-desktop/
     (it may ask to install "WSL" and restart; allow it. After restart, open Docker Desktop once,
     skip sign-in, and wait until it says *Engine running*.)
2. **PC needs:** 8 GB RAM or more and 20 GB free on C:. In Windows *Settings → System → Power*, set
   "When plugged in, put my device to sleep" to **Never**.
3. **Download `DR-Setup.bat`** (from Claude, or
   https://github.com/adarsh8traders/adarsh-billing/raw/main/dr/DR-Setup.bat) to the Desktop.
4. **Get two things from Supabase** (https://supabase.com/dashboard → project *adarsh-billing*):
   - **Database password**: *Project Settings → Database → Reset database password*. Use only
     letters and numbers (for example `Adarsh2026Backup`). Write it down somewhere safe.
   - **Connection string**: click **Connect** (top of the page) → **Session pooler** → copy the URI.
     It looks like `postgresql://postgres.nyuenbvsssujfyrrkdkc:[YOUR-PASSWORD]@aws-0-….pooler.supabase.com:5432/postgres`.
   - **Secret key**: *Project Settings → API Keys → Secret keys* → copy (starts with `sb_secret_`).
   Never send these to anyone, including Claude. You will paste them only into the setup window.
5. **Double-click `DR-Setup.bat`.** It will:
   - download the app into `C:\AdarshDR`,
   - ask you to paste the connection string (with your password in place of `[YOUR-PASSWORD]`)
     and the secret key (right-click pastes in the black window),
   - put 4 shortcuts on the Desktop, set the nightly backup,
   - take the first backup and do a **practice run** (first time downloads ~2 GB).
   At the end it shows e.g. `Check: 57 bills, last AT-57 on 17-12-2026 | 343 items | 7 staff logins`.
   Compare the last bill with the app. If it matches, setup is done.

## Desktop shortcuts

| Shortcut | When |
|---|---|
| **DR - Backup now** | Any time (it also runs by itself every night at 11:45 PM if the PC is on). |
| **DR - Practice run** | Once a month: checks the backup really loads. Phones are not touched. |
| **DR - Switch ON backup server** | Only when the cloud app is really down. |
| **DR - Back to main server** | When the cloud works again, to copy the DR bills back. |

## If the cloud goes down

1. Double-click **DR - Switch ON backup server**, type `YES`.
2. Wait for **BACKUP SERVER IS ON**. Keep the PC on and on the internet.
3. Within ~5 minutes every phone/computer that opens the app asks *"Switch to the backup server?"*
   → **OK** → log in with the same mobile and password. A red **BACKUP SERVER** bar shows at the top.
   (Staff can also tap *"Server: main · check for backup"* on the login screen.)
4. Bills made after the last backup (normally after 11:45 PM the night before) are not on the
   backup server — re-enter that day's bills from the printed copies if needed.

## When the cloud is back

1. Tell staff to stop billing for 10 minutes.
2. Double-click **DR - Back to main server**, type `YES`. It takes a safety copy of the cloud, copies
   all data and photos from this PC to the cloud (all or nothing), then tells the phones to switch back.
3. Phones show *"The main cloud server is back — switch back?"* → **OK** → log in.

## Notes

- Files live in `C:\AdarshDR` (`backups` keeps the last 30 nightly copies; `logs` has every run).
- If this PC restarts while DR is on, run **DR - Switch ON backup server** again (data is kept; the
  phone link changes and phones are told automatically).
- Staff added or passwords changed while on DR are not copied back; redo them after returning.
- Changing the database password later? Run `DR-Setup.bat` again and choose **N** to re-enter details.
