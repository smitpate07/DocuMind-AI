# DocuMind AI – Unlocking Document Intelligence

**DocuMind AI lets you talk to your documents.** Upload PDFs, Word files or text files, then:

- 💬 **Ask questions** in plain English and get answers that point to the exact file and page they came from.
- 📝 **Summarise** a long document into its key points, people, dates, figures, obligations and risks.
- ⚖️ **Compare** 2 to 5 documents side by side to see what they have in common and where they differ.

Summaries and comparisons are checked by you before they're final. You can then download them as PDF or Word reports.

## Who it's for

| If you work in… | DocuMind AI helps you… |
|---|---|
| **Legal** | Find a clause across many contracts ("What's the notice period?"), or compare two versions of an agreement. |
| **Finance** | Pull the key figures and risks out of a long report, or compare this year's report with last year's. |
| **HR** | Answer policy questions about leave, travel or expenses straight from the handbook, with the page to prove it. |
| **Research** | Group papers into a collection, ask questions across them, and summarise each one. |
| **Purchasing** | Compare supplier proposals on price, terms and commitments, and share a reviewed report. |
| **Compliance** | Spot obligations and risks, with a person approving every report and every answer traceable to its source. |

## What you can do

- **Ask questions:** answers use only your documents, never outside knowledge. Every point shows its source, and you're told when no source supports an answer. You can search everything or just one collection, and your past chats are saved.
- **Summarise:** get a clear, structured summary of any document.
- **Compare:** see similarities, differences and points unique to each document. Add a focus, such as "pricing", if you like.
- **Review and download:** approve a summary or comparison, ask for changes, or reject it. Approved ones download as PDF or Word.
- **Stay organised:** files uploaded together are kept together as a collection.
- **See your usage:** a simple dashboard shows your documents, questions and activity.
- **Keep it private:** your documents and chats are visible only to your account.

## How it works

![How DocuMind AI works: you use the website, which signs you in and sends requests to the DocuMind backend; the backend uses an AI model and keeps your data private](docs/images/architecture.svg)

Follow the numbers in the picture:

1. **You** open the DocuMind website in your browser.
2. **You sign in**, so only you can see your documents.
3. **The website sends your request** (an upload, a question, a summary) to the DocuMind backend in the cloud.
4. **Slower work goes into a queue.** Reading a new file or writing a summary happens in the background, so the website stays quick. The *Reader* makes each file searchable, and the *Analyst* writes summaries and comparisons.
5. **The AI model writes the answer** using only the relevant passages from your files, and everything is saved in your private storage.

### What happens when you click "Launch Workspace"

![Animated flow: Click (React, TypeScript) → Sign-in check (Supabase) → API (FastAPI, Python) → Background jobs (Redis, Celery) → Store and search (Postgres, S3) → AI answer (Gemini, OpenAI), with the answer streamed back to the browser with citations. Each stage's light turns red, yellow, then green](docs/images/launch-workspace-flow.svg)

Each stage's light goes **red** (waiting) → **yellow** (working) → **green** (done). Green arrows are requests and answers, yellow arrows are background jobs, and the red path shows that anyone who isn't signed in is sent to the sign-in page.

### Built with

The same parts as in the picture, with the technology behind each:

| Part | What it does | Technology |
|---|---|---|
| Website | What you see and click | React, TypeScript, TanStack, Tailwind CSS, hosted on Lovable |
| Sign-in | Accounts and secure login | Supabase Auth |
| API | Receives requests, searches, answers | Python, FastAPI |
| Job queue | Lines up background work | Redis |
| Reader & Analyst | Read files; write summaries and comparisons | Celery workers |
| AI model | Writes answers and summaries | Google Gemini |
| Database | Text, search index, chats and reports | PostgreSQL with pgvector |
| File storage | Your original files | Amazon S3 (or any S3-compatible storage) |
| Hosting | Runs the backend in the cloud | Docker containers on AWS ECS Fargate, set up with Terraform |

### Project folders

| Folder | What's inside |
|---|---|
| `src/` | The website |
| `backend/` | The backend: API, workers, database setup and cloud deployment |
| `docs/` | The architecture picture and the Supabase table scripts |
| `Makefile` | Shortcut commands to run and deploy (`make help` lists them) |

To run it on your own computer, see [backend/README.md](backend/README.md). Developers can find every API endpoint on the website's **API Docs** page.

