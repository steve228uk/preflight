import { useCallback, useRef, useState, type KeyboardEvent, type Ref, type RefCallback } from "react";
import { Bold, Code, Italic } from "lucide-react";
import { SummaryMarkdown } from "./SummaryMarkdown";

const formatting = [
  { label: "Bold", icon: Bold, marker: "**", placeholder: "bold text" },
  { label: "Italic", icon: Italic, marker: "*", placeholder: "italic text" },
  { label: "Inline code", icon: Code, marker: "`", placeholder: "code" },
];

type MarkdownEditorProps = {
  label: string;
  previewLabel?: string;
  value: string;
  onChange: (value: string) => void;
  fieldRef?: Ref<HTMLTextAreaElement>;
  id?: string;
  placeholder?: string;
  rows?: number;
  autoFocus?: boolean;
  disabled?: boolean;
  submitOnShortcut?: boolean;
  onEscape?: () => void;
};

export function MarkdownEditor({
  label, previewLabel = `${label} preview`, value, onChange, fieldRef, id, placeholder,
  rows = 3, autoFocus, disabled, submitOnShortcut, onEscape,
}: MarkdownEditorProps) {
  const [previewing, setPreviewing] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const connectField = useCallback<RefCallback<HTMLTextAreaElement>>((field) => {
    editor.current = field;
    if (typeof fieldRef === "function") return fieldRef(field);
    if (fieldRef) fieldRef.current = field;
  }, [fieldRef]);

  const format = (marker: string, placeholder: string) => {
    const field = editor.current;
    if (!field) return;
    const { selectionStart, selectionEnd } = field;
    const selection = value.slice(selectionStart, selectionEnd) || placeholder;
    onChange(value.slice(0, selectionStart) + marker + selection + marker + value.slice(selectionEnd));
    requestAnimationFrame(() => {
      if (!field.isConnected) return;
      field.focus({ preventScroll: true });
      const start = selectionStart + marker.length;
      field.setSelectionRange(start, start + selection.length);
    });
  };

  const handleKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && onEscape && !disabled) {
      event.stopPropagation();
      onEscape();
    }
    if (submitOnShortcut && !disabled && event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.closest("form")?.requestSubmit();
    }
  };

  return <div className="markdown-editor" onKeyDown={handleKey}>
    <div className="markdown-editor-toolbar">
      <div className="segmented" role="group" aria-label="Markdown editor mode">
        <button type="button" aria-pressed={!previewing} onClick={() => setPreviewing(false)}>Write</button>
        <button type="button" aria-pressed={previewing} onClick={() => setPreviewing(true)}>Preview</button>
      </div>
      {!previewing && <div className="markdown-formatting" role="group" aria-label="Markdown formatting">
        {formatting.map(({ label, icon: Icon, marker, placeholder }) =>
          <button key={label} className="icon-button" type="button" aria-label={label} title={label}
            disabled={disabled} onMouseDown={event => event.preventDefault()}
            onClick={() => format(marker, placeholder)}><Icon size={15} aria-hidden="true" /></button>
        )}
      </div>}
    </div>
    <textarea id={id} className="markdown-editor-input" ref={connectField} aria-label={label}
      hidden={previewing} autoFocus={autoFocus} disabled={disabled} value={value} rows={rows}
      placeholder={placeholder} onChange={event => onChange(event.target.value)} />
    {previewing && <div className="markdown-editor-preview" role="region" aria-label={previewLabel}>
      {value.trim() ? <SummaryMarkdown text={value} /> : <p className="markdown-preview-empty">Nothing to preview.</p>}
    </div>}
  </div>;
}
