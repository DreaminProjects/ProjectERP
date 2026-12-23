// Floating business assistant (chatbot + voice), modelled on the
// bottom-right assistant widgets Krishna referenced. The sidebar no longer
// carries an INTELLIGENCE section: this launcher is the single entry point
// to the Assistant, and on mobile the panel also surfaces the supplier
// bill scanner + business insights as quick actions above the chat.
import { useEffect, useRef, useState } from 'react';
import { Bot, ChartColumn, MessageCircle, Plus, ScanLine, X } from 'lucide-react';
import { AssistantChat } from './AssistantChat';

export type AssistantToolPage = 'scanner' | 'copilot';

const MOBILE_QUERY = '(max-width: 720px)';

function useIsMobile(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(MOBILE_QUERY).matches
      : false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  return isMobile;
}

export function FloatingAssistant({
  accessToken,
  businessName,
  onOpenTool,
}: {
  accessToken: string;
  businessName: string;
  onOpenTool: (page: AssistantToolPage) => void;
}) {
  const [open, setOpen] = useState(false);
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [chatKey, setChatKey] = useState(0);
  const isMobile = useIsMobile();
  const launcherRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        launcherRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    // Move focus into the panel so keyboard users land in the conversation.
    const input = panelRef.current?.querySelector<HTMLInputElement>('#assistant-command');
    input?.focus();
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  function close() {
    setOpen(false);
    launcherRef.current?.focus();
  }

  function newChat() {
    try { localStorage.removeItem('projecterp-assistant-chat-v1'); } catch { /* ignore */ }
    setChatKey((key) => key + 1);
  }

  function openTool(page: AssistantToolPage) {
    setOpen(false);
    onOpenTool(page);
  }

  return (
    <div className="floating-assistant">
      {open && (
        <section
          ref={panelRef}
          className="floating-assistant-panel"
          role="dialog"
          aria-label={`${businessName} assistant`}
        >
          <header className="floating-assistant-head">
            <span className="floating-assistant-avatar" aria-hidden="true"><Bot size={20} /></span>
            <span className="floating-assistant-title">
              <strong>{businessName} Assistant</strong>
              <span className="floating-assistant-status">
                <span className={`floating-assistant-dot ${aiAvailable ? 'ai-on' : ''}`} aria-hidden="true" />
                {aiAvailable === null
                  ? 'Online'
                  : aiAvailable
                    ? 'AI understanding on'
                    : 'Online · standard commands'}
              </span>
            </span>
            <button type="button" className="floating-assistant-head-btn" onClick={newChat}>
              <Plus size={15} /> New chat
            </button>
            <button
              type="button"
              className="floating-assistant-head-btn floating-assistant-close"
              aria-label="Close assistant"
              onClick={close}
            >
              <X size={17} />
            </button>
          </header>

          {isMobile && (
            <div className="floating-assistant-actions" aria-label="Assistant quick actions">
              <button type="button" onClick={() => openTool('scanner')}>
                <span className="floating-assistant-action-icon"><ScanLine size={18} /></span>
                <span>
                  <strong>Scan supplier bill</strong>
                  <small>Photo a bill, draft the purchase</small>
                </span>
              </button>
              <button type="button" onClick={() => openTool('copilot')}>
                <span className="floating-assistant-action-icon"><ChartColumn size={18} /></span>
                <span>
                  <strong>Business insights</strong>
                  <small>Sales, stock and credit highlights</small>
                </span>
              </button>
            </div>
          )}

          <AssistantChat
            key={chatKey}
            accessToken={accessToken}
            embedded
            onAiStatus={setAiAvailable}
          />
        </section>
      )}

      <button
        ref={launcherRef}
        type="button"
        className={`floating-assistant-launcher ${open ? 'open' : ''}`}
        aria-label={open ? 'Close business assistant' : 'Open business assistant'}
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {open ? <X size={24} /> : <MessageCircle size={26} />}
        {!open && <span className="floating-assistant-launcher-dot" aria-hidden="true" />}
      </button>
    </div>
  );
}
