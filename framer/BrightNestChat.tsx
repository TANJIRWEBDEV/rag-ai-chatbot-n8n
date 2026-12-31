import {
    useEffect,
    useRef,
    useState,
    type CSSProperties,
    type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { addPropertyControls, ControlType, RenderTarget } from "framer"

interface Message {
    id: string
    role: "bot" | "user"
    text: string
    failed?: boolean
}

interface Props {
    webhookUrl: string
    assistantName: string
    subtitle: string
    greeting: string
    suggestions: string[]
    phone: string
    email: string
    accent: string
    dark: string
    surface: string
    bubble: string
    style?: CSSProperties
}

const STORE_KEY = "brightnest-chat"
const TIMEOUT_MS = 90000
const FONT = '"Public Sans", "Public Sans Placeholder", system-ui, sans-serif'

const newId = () =>
    typeof crypto !== "undefined" && crypto.randomUUID
        ? crypto.randomUUID()
        : Date.now().toString(36) + Math.random().toString(36).slice(2)

// Turns **bold**, emails and phone numbers into elements. Never uses raw HTML.
function inline(text: string, color: string): ReactNode[] {
    const parts = text.split(
        /(\*\*[^*]+\*\*|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b\d{3}-\d{3}-\d{4}\b|\b911\b)/g
    )
    return parts.map((part, i) => {
        if (/^\*\*[^*]+\*\*$/.test(part))
            return <strong key={i}>{part.slice(2, -2)}</strong>
        const link: CSSProperties = {
            color,
            fontWeight: 600,
            textDecoration: "underline",
            textUnderlineOffset: 2,
        }
        if (/^\d{3}-\d{3}-\d{4}$/.test(part))
            return (
                <a key={i} href={"tel:+1" + part.replace(/-/g, "")} style={link}>
                    {part}
                </a>
            )
        if (/^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(part))
            return (
                <a key={i} href={"mailto:" + part} style={link}>
                    {part}
                </a>
            )
        return part
    })
}

function MessageText({ text }: { text: string }) {
    const lines = text.trim().split(/\n+/)
    return (
        <>
            {lines.map((line, i) => {
                const source = line.match(/^\W*source\W*:\W*(.+)$/i)
                if (source)
                    return (
                        <div
                            key={i}
                            style={{
                                marginTop: 8,
                                paddingTop: 8,
                                borderTop: "1px solid rgba(30,14,5,0.1)",
                                fontSize: 12,
                                opacity: 0.7,
                            }}
                        >
                            From: {source[1].replace(/\*/g, "").trim()}
                        </div>
                    )
                const item = line.match(/^\s*(?:[-*•]|(\d+)\.)\s+(.*)$/)
                if (item)
                    return (
                        <div key={i} style={{ display: "flex", gap: 8, marginTop: 4 }}>
                            <span aria-hidden={!item[1]}>
                                {item[1] ? item[1] + "." : "•"}
                            </span>
                            <span style={{ minWidth: 0 }}>
                                {inline(item[2], "inherit")}
                            </span>
                        </div>
                    )
                return (
                    <div key={i} style={{ marginTop: i ? 8 : 0 }}>
                        {inline(line, "inherit")}
                    </div>
                )
            })}
        </>
    )
}

function readReply(raw: string): string {
    try {
        const data = JSON.parse(raw)
        const first = Array.isArray(data) ? data[0] : data
        const reply = first?.output ?? first?.text
        return typeof reply === "string" ? reply.trim() : ""
    } catch {
        return ""
    }
}

/**
 * Chat bubble that talks to an n8n Chat Trigger.
 *
 * @framerSupportedLayoutWidth fixed
 * @framerSupportedLayoutHeight fixed
 * @framerIntrinsicWidth 64
 * @framerIntrinsicHeight 64
 */
export default function BrightNestChat(props: Props) {
    const {
        webhookUrl,
        assistantName = "Sunny",
        subtitle = "BrightNest AI assistant",
        greeting = "Hi, I'm Sunny! How can I help with your heating or cooling?",
        suggestions = [],
        phone = "512-555-0142",
        email = "service@brightnest.example",
        accent = "#FF6A1A",
        dark = "#1E0E05",
        surface = "#FFFCF9",
        bubble = "#F5EFEB",
        style,
    } = props

    const isCanvas = RenderTarget.current() === RenderTarget.canvas
    const [ready, setReady] = useState(false)
    const [open, setOpen] = useState(false)
    const [phoneLayout, setPhoneLayout] = useState(false)
    const [messages, setMessages] = useState<Message[]>([])
    const [draft, setDraft] = useState("")
    const [busy, setBusy] = useState(false)
    const [slow, setSlow] = useState(false)

    const session = useRef("")
    const request = useRef<AbortController | null>(null)
    const log = useRef<HTMLDivElement>(null)
    const input = useRef<HTMLTextAreaElement>(null)
    const launcher = useRef<HTMLButtonElement>(null)

    // Restore the chat after a page reload in the same tab.
    useEffect(() => {
        if (isCanvas) return
        try {
            const saved = JSON.parse(sessionStorage.getItem(STORE_KEY) || "null")
            if (saved?.session && Array.isArray(saved.messages)) {
                session.current = saved.session
                setMessages(saved.messages)
            }
        } catch {
            // Storage can be blocked. The chat still works without it.
        }
        if (!session.current) session.current = newId()
        const query = window.matchMedia("(max-width: 600px)")
        const update = () => setPhoneLayout(query.matches)
        update()
        query.addEventListener("change", update)
        setReady(true)
        return () => {
            query.removeEventListener("change", update)
            request.current?.abort()
        }
    }, [isCanvas])

    useEffect(() => {
        if (!ready) return
        try {
            sessionStorage.setItem(
                STORE_KEY,
                JSON.stringify({ session: session.current, messages })
            )
        } catch {
            // Ignore blocked storage.
        }
    }, [messages, ready])

    // Always show the newest message.
    useEffect(() => {
        const box = log.current
        if (open && box) box.scrollTop = box.scrollHeight
    }, [messages, busy, slow, open])

    useEffect(() => {
        if (!open) return
        // On phones the keyboard would cover the suggested questions.
        if (!phoneLayout) input.current?.focus({ preventScroll: true })
        const onKey = (event: KeyboardEvent) => {
            if (event.key === "Escape") close()
        }
        window.addEventListener("keydown", onKey)
        return () => window.removeEventListener("keydown", onKey)
    }, [open])

    // On phones the chat fills the screen, so the page behind must not scroll.
    useEffect(() => {
        if (!open || !phoneLayout) return
        const before = document.documentElement.style.overflow
        document.documentElement.style.overflow = "hidden"
        return () => {
            document.documentElement.style.overflow = before
        }
    }, [open, phoneLayout])

    function close() {
        setOpen(false)
        launcher.current?.focus({ preventScroll: true })
    }

    function restart() {
        request.current?.abort()
        request.current = null
        session.current = newId()
        setBusy(false)
        setSlow(false)
        setMessages([])
        setDraft("")
        input.current?.focus({ preventScroll: true })
    }

    async function send(value: string) {
        const text = value.trim()
        if (!text || busy) return
        const mine = session.current
        const controller = new AbortController()
        request.current = controller
        setMessages((list) => [...list, { id: newId(), role: "user", text }])
        setDraft("")
        setBusy(true)
        const slowTimer = setTimeout(() => setSlow(true), 9000)
        const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS)
        let reply = ""
        try {
            const response = await fetch(webhookUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    action: "sendMessage",
                    sessionId: mine,
                    chatInput: text,
                }),
                signal: controller.signal,
            })
            if (response.ok) reply = readReply(await response.text())
        } catch {
            // Handled below: an empty reply shows the contact details.
        } finally {
            clearTimeout(slowTimer)
            clearTimeout(timeout)
        }
        // The visitor started a new chat, or left the page.
        if (request.current !== controller) return
        request.current = null
        setBusy(false)
        setSlow(false)
        setMessages((list) => [
            ...list,
            {
                id: newId(),
                role: "bot",
                failed: !reply,
                text:
                    reply ||
                    `Sorry, I can't answer right now. Please call ${phone} or email ${email}.\n\nIf you smell gas or a carbon monoxide alarm is on, leave the house now and call 911 from outside.`,
            },
        ])
    }

    const iconButton: CSSProperties = {
        width: 40,
        height: 40,
        display: "grid",
        placeItems: "center",
        border: "none",
        borderRadius: 20,
        background: "transparent",
        color: "#fff",
        cursor: "pointer",
        padding: 0,
        flexShrink: 0,
    }
    const row = (role: "bot" | "user"): CSSProperties => ({
        alignSelf: role === "user" ? "flex-end" : "flex-start",
        maxWidth: "86%",
        padding: "11px 14px",
        borderRadius: 16,
        borderBottomRightRadius: role === "user" ? 4 : 16,
        borderBottomLeftRadius: role === "bot" ? 4 : 16,
        background: role === "user" ? dark : bubble,
        color: role === "user" ? "#fff" : dark,
        overflowWrap: "anywhere",
    })
    const canSend = draft.trim().length > 0 && !busy

    const panel = (
        <div
            role="dialog"
            aria-label={`Chat with ${assistantName}`}
            className="bn-chat"
            data-lenis-prevent=""
            onWheel={(event) => event.stopPropagation()}
            style={{
                position: "fixed",
                zIndex: 2147483000,
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                background: surface,
                color: dark,
                fontFamily: FONT,
                fontSize: 15,
                lineHeight: 1.5,
                textAlign: "left",
                boxSizing: "border-box",
                ...(phoneLayout
                    ? { top: 0, left: 0, width: "100%", height: "100dvh" }
                    : {
                          right: 24,
                          bottom: 100,
                          width: 390,
                          height: "min(620px, calc(100dvh - 124px))",
                          borderRadius: 20,
                          border: "1px solid rgba(30,14,5,0.08)",
                          boxShadow:
                              "0 2px 6px rgba(30,14,5,0.08), 0 20px 50px rgba(30,14,5,0.22)",
                      }),
            }}
        >
            <style>{`
                .bn-chat button:focus-visible,.bn-chat a:focus-visible,.bn-launch:focus-visible{outline:3px solid ${accent};outline-offset:2px}
                .bn-chat textarea::placeholder{color:rgba(30,14,5,.55)}
                .bn-chip:hover{background:${bubble}!important}
                @keyframes bn-in{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:none}}
                @keyframes bn-dot{0%,60%,100%{opacity:.3;transform:none}30%{opacity:1;transform:translateY(-3px)}}
                .bn-chat{animation:bn-in .22s ease-out}
                .bn-dot{animation:bn-dot 1.2s infinite}
                @media (prefers-reduced-motion:reduce){.bn-chat,.bn-dot{animation:none}}
            `}</style>
            <div
                style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "14px 10px 14px 16px",
                    background: dark,
                    color: "#fff",
                    flexShrink: 0,
                }}
            >
                <HouseIcon accent={accent} />
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 16, lineHeight: 1.3 }}>
                        {assistantName}
                    </div>
                    <div style={{ fontSize: 13, opacity: 0.75, lineHeight: 1.3 }}>
                        {subtitle}
                    </div>
                </div>
                <button
                    type="button"
                    onClick={restart}
                    aria-label="Start a new chat"
                    title="Start a new chat"
                    style={iconButton}
                >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" />
                    </svg>
                </button>
                <button
                    type="button"
                    onClick={close}
                    aria-label="Close chat"
                    title="Close chat"
                    style={iconButton}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                        <path d="M6 6l12 12M18 6 6 18" />
                    </svg>
                </button>
            </div>

            <div
                ref={log}
                role="log"
                aria-live="polite"
                aria-label="Messages"
                tabIndex={0}
                style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: "auto",
                    overscrollBehavior: "contain",
                    display: "flex",
                    flexDirection: "column",
                    gap: 10,
                    padding: 16,
                }}
            >
                <div style={row("bot")}>
                    <MessageText text={greeting} />
                </div>
                {messages.length === 0 && (
                    <div
                        style={{
                            display: "flex",
                            flexDirection: "column",
                            alignItems: "flex-start",
                            gap: 8,
                            marginTop: 4,
                        }}
                    >
                        {suggestions.map((question, i) => (
                            <button
                                key={i}
                                type="button"
                                className="bn-chip"
                                onClick={() => send(question)}
                                style={{
                                    font: "inherit",
                                    fontWeight: 500,
                                    fontSize: 14,
                                    textAlign: "left",
                                    color: dark,
                                    background: "#fff",
                                    border: `1px solid ${accent}`,
                                    borderRadius: 20,
                                    padding: "9px 14px",
                                    cursor: "pointer",
                                }}
                            >
                                {question}
                            </button>
                        ))}
                    </div>
                )}
                {messages.map((message) => (
                    <div
                        key={message.id}
                        style={{
                            ...row(message.role),
                            ...(message.failed && {
                                border: `1px solid ${accent}`,
                                background: "#fff",
                            }),
                        }}
                    >
                        {message.role === "user" ? (
                            <span style={{ whiteSpace: "pre-wrap" }}>
                                {message.text}
                            </span>
                        ) : (
                            <MessageText text={message.text} />
                        )}
                    </div>
                ))}
                {busy && (
                    <div style={row("bot")} aria-label={`${assistantName} is typing`}>
                        <span style={{ display: "flex", alignItems: "center", gap: 5, minHeight: 22 }}>
                            {[0, 1, 2].map((dot) => (
                                <span
                                    key={dot}
                                    className="bn-dot"
                                    style={{
                                        width: 7,
                                        height: 7,
                                        borderRadius: 4,
                                        background: dark,
                                        animationDelay: `${dot * 0.15}s`,
                                    }}
                                />
                            ))}
                            {slow && (
                                <span style={{ marginLeft: 6, fontSize: 13 }}>
                                    Still working on it…
                                </span>
                            )}
                        </span>
                    </div>
                )}
            </div>

            <form
                onSubmit={(event) => {
                    event.preventDefault()
                    send(draft)
                }}
                style={{
                    display: "flex",
                    alignItems: "flex-end",
                    gap: 8,
                    margin: 0,
                    padding: "12px 12px 6px",
                    borderTop: "1px solid rgba(30,14,5,0.1)",
                    flexShrink: 0,
                }}
            >
                <textarea
                    ref={input}
                    value={draft}
                    rows={1}
                    maxLength={1000}
                    aria-label="Your message"
                    placeholder="Type your message"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                        if (
                            event.key === "Enter" &&
                            !event.shiftKey &&
                            !event.nativeEvent.isComposing
                        ) {
                            event.preventDefault()
                            send(draft)
                        }
                    }}
                    style={{
                        flex: 1,
                        minWidth: 0,
                        height: draft.length > 38 || draft.includes("\n") ? 72 : 44,
                        resize: "none",
                        boxSizing: "border-box",
                        padding: "9px 14px",
                        borderRadius: 14,
                        border: "1px solid rgba(30,14,5,0.25)",
                        background: "#fff",
                        color: dark,
                        fontFamily: FONT,
                        fontSize: 16,
                        lineHeight: 1.5,
                    }}
                />
                <button
                    type="submit"
                    disabled={!canSend}
                    aria-label="Send message"
                    style={{
                        ...iconButton,
                        width: 44,
                        height: 44,
                        borderRadius: 22,
                        background: canSend ? accent : bubble,
                        color: dark,
                        opacity: canSend ? 1 : 0.6,
                        cursor: canSend ? "pointer" : "default",
                    }}
                >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M12 19V5M5.5 11.5 12 5l6.5 6.5" />
                    </svg>
                </button>
            </form>
            <div
                style={{
                    padding: "0 16px 12px",
                    fontSize: 12,
                    lineHeight: 1.4,
                    textAlign: "center",
                    color: "rgba(30,14,5,0.7)",
                    flexShrink: 0,
                }}
            >
                AI answers can be wrong. In an emergency, call 911.
            </div>
        </div>
    )

    return (
        <div style={{ position: "relative", width: 64, height: 64, ...style }}>
            <button
                ref={launcher}
                type="button"
                className="bn-launch"
                aria-label={open ? "Close chat" : `Chat with ${assistantName}`}
                aria-expanded={open}
                onClick={() => (open ? close() : setOpen(true))}
                style={{
                    width: "100%",
                    height: "100%",
                    display: "grid",
                    placeItems: "center",
                    border: "none",
                    borderRadius: "50%",
                    padding: 0,
                    background: accent,
                    color: dark,
                    cursor: "pointer",
                    boxShadow:
                        "0 1px 3px rgba(30,14,5,0.2), 0 8px 24px rgba(30,14,5,0.25)",
                }}
            >
                {open ? (
                    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                        <path d="M6 6l12 12M18 6 6 18" />
                    </svg>
                ) : (
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M21 11.5a8.4 8.4 0 0 1-12.2 7.5L3 21l2-5.8A8.4 8.4 0 1 1 21 11.5Z" />
                        <path d="M8.5 11.5h.01M12.5 11.5h.01M16.5 11.5h.01" strokeWidth="2.6" />
                    </svg>
                )}
            </button>
            {ready && open && createPortal(panel, document.body)}
        </div>
    )
}

function HouseIcon({ accent }: { accent: string }) {
    return (
        <svg width="36" height="36" viewBox="0 0 36 36" fill="none" aria-hidden="true" style={{ flexShrink: 0 }}>
            <rect width="36" height="36" rx="8" fill={accent} />
            <path d="M8 18.2 18 9.5l10 8.7M11 16v10.5h14V16" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="18" cy="20" r="3" fill="#fff" />
        </svg>
    )
}

addPropertyControls(BrightNestChat, {
    webhookUrl: {
        type: ControlType.String,
        title: "Webhook URL",
        defaultValue:
            "https://YOUR_N8N_DOMAIN/webhook/YOUR_CHAT_ID/chat",
    },
    assistantName: { type: ControlType.String, title: "Name", defaultValue: "Sunny" },
    subtitle: {
        type: ControlType.String,
        title: "Subtitle",
        defaultValue: "BrightNest AI assistant",
    },
    greeting: {
        type: ControlType.String,
        title: "Greeting",
        displayTextArea: true,
        defaultValue: "Hi, I'm Sunny! How can I help with your heating or cooling?",
    },
    suggestions: {
        type: ControlType.Array,
        title: "Questions",
        control: { type: ControlType.String },
        defaultValue: [
            "How much is an AC tune-up?",
            "My AC is running but not cooling",
            "Which areas do you serve?",
            "I need a repair visit",
        ],
        maxCount: 5,
    },
    phone: { type: ControlType.String, title: "Phone", defaultValue: "512-555-0142" },
    email: {
        type: ControlType.String,
        title: "Email",
        defaultValue: "service@brightnest.example",
    },
    accent: { type: ControlType.Color, title: "Accent", defaultValue: "#FF6A1A" },
    dark: { type: ControlType.Color, title: "Dark", defaultValue: "#1E0E05" },
    surface: { type: ControlType.Color, title: "Background", defaultValue: "#FFFCF9" },
    bubble: { type: ControlType.Color, title: "Bot bubble", defaultValue: "#F5EFEB" },
})
