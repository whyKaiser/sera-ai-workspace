"use client";

import { BrainCircuit, ChevronDown, Code2, Zap } from "lucide-react";
import { CHAT_MODES, PRODUCT, type ChatMode } from "./sera-config";

export function ModeIcon({ mode, size = 15 }: { mode: ChatMode; size?: number }) {
  if (mode === "think") return <BrainCircuit size={size} aria-hidden="true" />;
  if (mode === "code") return <Code2 size={size} aria-hidden="true" />;
  return <Zap size={size} aria-hidden="true" />;
}

type ModePickerProps = {
  ar: boolean;
  mode: ChatMode;
  open: boolean;
  onToggle(): void;
  onSelect(mode: ChatMode): void;
  translate(arabic: string, english: string): string;
};

export function ModePicker({
  ar,
  mode,
  open,
  onToggle,
  onSelect,
  translate,
}: ModePickerProps) {
  const selected = CHAT_MODES.find((item) => item.id === mode) || CHAT_MODES[0];

  return (
    <div className="model-picker">
      <button
        className="model-button"
        onClick={onToggle}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`${ar ? selected.ar : selected.en} — ${PRODUCT.model}`}
      >
        <ModeIcon mode={mode} />
        <span>{ar ? selected.ar : selected.en}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="model-menu" role="menu" aria-label={translate("اختر وضع المساعد", "Choose assistant mode")}>
          <header><b>{translate("طريقة الإجابة", "Response mode")}</b><small>{PRODUCT.model}</small></header>
          {CHAT_MODES.map((item) => (
            <button
              type="button"
              role="menuitemradio"
              aria-checked={mode === item.id}
              className={mode === item.id ? "active" : ""}
              key={item.id}
              onClick={() => onSelect(item.id)}
            >
              <span><ModeIcon mode={item.id} size={17} /></span>
              <span><b>{ar ? item.ar : item.en}</b><small>{ar ? item.descriptionAr : item.descriptionEn}</small></span>
              <i />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
