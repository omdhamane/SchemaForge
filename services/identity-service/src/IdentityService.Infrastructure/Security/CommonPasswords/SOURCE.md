# Common-password list

`common-passwords.txt` is the 100,000 most common passwords from the Pwdb set, used to refuse
common passwords at sign-up (FR-002, research R6). It is data only: it is read into a set at
start and never executed, and no network lookup is made.

| Item | Value |
| --- | --- |
| Source | [SecLists](https://github.com/danielmiessler/SecLists) `Passwords/Common-Credentials/Pwdb_top-100000.txt` |
| Commit | `12274c98fdebe98c7a7284914436a472ed469aed` (last commit touching the file, fetched 2026-11-10) |
| SHA-256 | `07f876a616f08fb2cc5c3e0ce04e4a6d1123380580472b0997baebc4e8226977` |
| Lines | 100,000, UTF-8, LF |
| Licence | MIT, see `LICENSE` in this directory (copied unchanged from the SecLists repository) |

To update: download the file at a new commit, check the line count, update the commit and hash
here, and run the identity-service unit tests (`CommonPasswordListTests` checks the count and the
presence of these files).
