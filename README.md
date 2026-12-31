# RAG AI Chatbot with CRM (n8n + Gemini + Pinecone + HubSpot + MCP)

A website chatbot that answers from a company's own PDFs, saves leads in HubSpot and alerts the team on Telegram. The owner can also search the same documents from Claude through an MCP server. Built as 11 connected n8n workflows for a demo heating and cooling company, BrightNest.

[![Demo of the RAG chatbot](docs/demo-preview.gif)](docs/demo.mp4)

**[Watch the full demo video](docs/demo.mp4)** (2:23) · **[Read the case study](https://contra.com/p/vLkN2vA6-rag-ai-chatbot-with-crm-or-n8n-ai-agent-pinecone-hub-spot-mcp)**

![Main chat workflow in n8n](docs/1-rag-chat-assistant.png)

## What it does

- Learns from PDFs placed in a Google Drive folder, and replaces the old version when a file is updated
- Answers questions from those documents and names the source
- Says it doesn't have the information when the documents don't cover the question
- Collects visit requests, asks for a clear "yes", then creates the contact and deal in HubSpot
- Sends name, email and phone changes to a person instead of editing the CRM
- Skips the AI for gas, smoke, fire and carbon monoxide messages and gives fixed safety steps
- Logs each chat in Google Sheets with emails and phone numbers hidden
- Gives the owner two read-only MCP tools to use from Claude

## How it works

```mermaid
flowchart LR
    P[PDF in Google Drive] --> L[Load Documents]
    L --> V[(Pinecone)]
    L -->|no readable text| T[Telegram team alert]
    A[Website chat] --> E{Emergency words?}
    E -->|yes| S[Fixed safety steps]
    E -->|yes| T
    E -->|no| B[AI Agent: Gemini]
    B --> V
    B --> D[Save Lead]
    B --> C[Change Request]
    D --> H[Save to HubSpot]
    H --> T
    C -->|HubSpot task| T
    B --> G[Chat Log: Google Sheets]
    S --> G
    M[Claude] --> N[MCP Server]
    N --> V
    N --> U[Unanswered Questions]
    U --> G
```

| Workflow | Job |
|---|---|
| `01-load-documents` | Checks each PDF, removes the old version, saves the text in Pinecone |
| `02-chat-assistant` | Emergency check, AI agent with memory and 3 tools, log and reply |
| `03-save-lead` | Checks the details and the customer's yes in code, allows one request per chat |
| `04-save-to-hubspot` | Runs in the background: finds or creates the contact, creates the deal, alerts the team |
| `05-change-request` | Creates a HubSpot task and a Telegram alert, so a person makes the change |
| `06-chat-log` | Hides emails and phone numbers, marks what the bot could not answer, adds a row |
| `07-team-alert` | One shared Telegram sender for the other workflows |
| `08-error-alert` | Error workflow: sends the failed workflow, the step and the reason to Telegram |
| `09-unanswered-questions` | Lists the questions that the documents don't cover |
| `10-mcp-server` | Two read-only tools for the owner's AI app, protected with a bearer token |
| `11-owner-assistant` | Small private test agent that uses the MCP server from inside n8n |

## Design decisions

**The AI talks, code decides.** The agent runs the conversation, but it can't send a lead by itself. `03-save-lead` checks the name, email and phone, and looks for a clear yes in the customer's last message:

```js
const saidYes = /\b(yes|yeah|yep|yup|sure|confirm|confirmed|ok|okay|go ahead|send it|please do|correct|sounds good)\b/.test(said);
const hasChange = /\b(no|not|don'?t|wait|change|instead|actually|but)\b/.test(said);
const looksLikeDetails = /@|\d{6,}/.test(said);
if (!saidYes || hasChange || looksLikeDetails) {
  return stop('needs_confirmation', 'Not sent yet. Show a short summary ...');
}
```

**Emergencies don't wait for the AI.** A keyword check runs first. A message about a gas smell gets fixed safety steps in about 2 seconds, and the team is alerted.

**"Not mentioned" is not "no".** In an early test, the bot said the company doesn't install solar panels, but the documents never mention them. The instructions now separate "the documents say no" from "I don't have that information".

**Reply first, save in the background.** Waiting for HubSpot made the reply after "yes" take over 30 seconds. Moving the save to a separate workflow cut it to about 14 seconds. If HubSpot fails, the lead details go to the team on Telegram.

**A person changes customer data.** Anyone can type someone else's email into a website chat. So a change request becomes a task, and the reply is the same whether or not that email exists.

## Tech stack

n8n, Google Gemini (chat and embeddings), Pinecone, HubSpot, Telegram, Google Drive, Google Sheets, MCP, Framer, React, TypeScript, JavaScript

## Setup

You need n8n, a Google account, a Gemini API key, a Pinecone account, a HubSpot account and a Telegram bot.

1. **Pinecone:** create an index named `brightnest-docs` with 3072 dimensions and the cosine metric. The workflows use the namespace `brightnest`.
2. **Google Drive:** create an empty folder for the documents.
3. **Google Sheets:** create a spreadsheet and import [`sheets/Chat-Log.csv`](sheets/Chat-Log.csv) for the column names. Keep the tab name `Sheet1`.
4. **HubSpot:** create a single-line text contact property with the internal name `last_submission_id`.
5. **Import the workflows** from [`workflows/`](workflows) in this order: `07`, `08`, `06`, `04`, `03`, `05`, `09`, `01`, `02`, `10`, `11`.
6. **Add your credentials** to the Google, Gemini, Pinecone, HubSpot and Telegram nodes. For `10` and `11`, create a bearer token credential. None are included here.
7. **Replace the placeholders:**

| Placeholder | Where | Replace with |
|---|---|---|
| `YOUR_DRIVE_FOLDER_ID` | 01 | Your documents folder |
| `YOUR_TELEGRAM_CHAT_ID` | 01, 05, 07, 08 | The chat that gets the alerts |
| `YOUR_GOOGLE_SHEET_ID` | 06, 09 | Your chat log spreadsheet |
| `YOUR_HUBSPOT_OWNER_ID` | 04, 05 | The owner of new deals and tasks |
| `YOUR_HUBSPOT_PORTAL_ID` | 04, 05 | Your HubSpot account ID, used in the alert links |
| `YOUR_N8N_DOMAIN` | 11, chat widget | Your n8n address |
| `YOUR_CHAT_ID` | chat widget | The ID in the chat URL of `02-chat-assistant` |
| `SAVE_LEAD_WORKFLOW_ID` | 02 | Your imported `03-save-lead` |
| `CHANGE_REQUEST_WORKFLOW_ID` | 02 | Your imported `05-change-request` |
| `CHAT_LOG_WORKFLOW_ID` | 02 | Your imported `06-chat-log` |
| `TEAM_ALERT_WORKFLOW_ID` | 02, 03, 04 | Your imported `07-team-alert` |
| `SAVE_TO_HUBSPOT_WORKFLOW_ID` | 03 | Your imported `04-save-to-hubspot` |
| `UNANSWERED_QUESTIONS_WORKFLOW_ID` | 10 | Your imported `09-unanswered-questions` |

8. **Error alerts:** in the settings of each workflow, choose `08-error-alert` as the Error Workflow.
9. **Publish** the workflows, except `11-owner-assistant`, which is only for testing. Then upload the PDFs from [`documents/`](documents) to your Drive folder. `scanned_test.pdf` has no readable text, so it should trigger the alert.
10. **Website chat:** add [`framer/BrightNestChat.tsx`](framer/BrightNestChat.tsx) to Framer as a code component and set the Webhook URL to your chat URL.
11. **Claude:** add your MCP server address, `https://YOUR_N8N_DOMAIN/mcp/brightnest-owner`, as a custom connector with the bearer token.

## Current limits

- Reads PDFs with real text only. Scanned files are not read, and the team is told
- The emergency check looks for English keywords
- The bot sends visit requests. It doesn't book a time in a calendar
- One visit request per chat
- Phone checks and masking are made for US numbers
- The timezone is `America/Chicago` in several nodes

## Screenshots

**1. Chat Assistant**

![Chat Assistant](docs/1-rag-chat-assistant.png)

**2. Load Documents**

![Load Documents](docs/2-load-documents.png)

**3. Save Lead**

![Save Lead](docs/3-save-lead.png)

**4. Save to HubSpot**

![Save to HubSpot](docs/4-save-to-hubspot.png)

**5. Change Request**

![Change Request](docs/5-change-request.png)

**6. MCP Server, Chat Log, Team Alert and Error Alert**

![MCP Server, Chat Log and alerts](docs/6-mcp-chat-log-alerts.png)

## About

BrightNest Heating & Air is a demo company made for this build. The documents, phone numbers and emails in this repo are made up.

Designed and built by Tanjir I., Framer Expert and n8n automation developer.

[Case study](https://contra.com/p/vLkN2vA6-rag-ai-chatbot-with-crm-or-n8n-ai-agent-pinecone-hub-spot-mcp) · [Website](https://tanjir-i.framer.website/) · [Contra](https://contra.com/tanjir_islam_e2rkus05) · [LinkedIn](https://www.linkedin.com/in/tanjir-i-5ab6b6373/)
