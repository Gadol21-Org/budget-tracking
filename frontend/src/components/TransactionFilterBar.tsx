import { useEffect, useRef } from "react";
import { Icon } from "./Icon";
import {
  activeFilterChips,
  amountFilterError,
  emptyTxFilter,
  hasActiveFilters,
  type TxFilter,
} from "../txFilter";

interface Props {
  filter: TxFilter;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (next: TxFilter) => void;
}

/**
 * Compact search/filter bar with removable active chips and an expandable inline filter card.
 * Each criterion renders its own `.txf-section` block so future criteria (text, category, type…)
 * slot in without changing the outer shell or chip bar.
 */
export function TransactionFilterBar({ filter, open, onOpenChange, onChange }: Props) {
  const chips = activeFilterChips(filter);
  const active = hasActiveFilters(filter);
  const amountErr = amountFilterError(filter.amount);
  const firstInputRef = useRef<HTMLInputElement>(null);
  const wasOpen = useRef(open);

  useEffect(() => {
    if (open && !wasOpen.current) firstInputRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const setScope = (scope: TxFilter["scope"]) => {
    if (filter.scope !== scope) onChange({ ...filter, scope });
  };

  const setAmountMode = (mode: "exact" | "range") => {
    if (mode === "range" && filter.amount.mode === "exact") {
      onChange({ ...filter, amount: { mode: "range", min: filter.amount.exact, max: "" } });
    } else if (mode === "exact" && filter.amount.mode === "range") {
      onChange({ ...filter, amount: { mode: "exact", exact: filter.amount.min || filter.amount.max } });
    }
  };

  return (
    <div className="txf-wrap">
      <div className="txf-bar">
        <button
          type="button"
          className={`txf-toggle${open || active ? " active" : ""}`}
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
        >
          <Icon name="search" size={16} />
          <span>חיפוש וסינון</span>
          {!open && chips.length > 0 ? <span className="txf-badge">{chips.length}</span> : null}
        </button>

        {!open &&
          chips.map((c) => (
            <button
              key={c.id}
              type="button"
              className="txf-chip"
              aria-label={`הסר סינון ${c.label}`}
              onClick={() => onChange(c.clear(filter))}
            >
              <span>{c.label}</span>
              <Icon name="x" size={14} />
            </button>
          ))}

        {!open && active ? (
          <button
            type="button"
            className="linkbtn txf-clear"
            onClick={() => onChange(emptyTxFilter())}
          >
            נקה הכול
          </button>
        ) : null}
      </div>

      {open ? (
        <form
          className="card txf-panel"
          onSubmit={(e) => {
            e.preventDefault();
            onOpenChange(false);
          }}
        >
          <div className="txf-section">
            <div className="txf-label">טווח זמן</div>
            <div className="seg txf-seg">
              <button
                type="button"
                aria-pressed={filter.scope === "period"}
                onClick={() => setScope("period")}
              >
                בתקופה הנוכחית
              </button>
              <button
                type="button"
                aria-pressed={filter.scope === "all"}
                onClick={() => setScope("all")}
              >
                כל הזמן
              </button>
            </div>
          </div>

          <div className="txf-section">
            <div className="txf-section-head">
              <span className="txf-label">סכום (₪)</span>
              <div className="seg txf-seg txf-mode">
                <button
                  type="button"
                  aria-pressed={filter.amount.mode === "exact"}
                  onClick={() => setAmountMode("exact")}
                >
                  מדויק
                </button>
                <button
                  type="button"
                  aria-pressed={filter.amount.mode === "range"}
                  onClick={() => setAmountMode("range")}
                >
                  טווח
                </button>
              </div>
            </div>

            {filter.amount.mode === "exact" ? (
              <input
                ref={firstInputRef}
                className="txf-input"
                type="text"
                inputMode="decimal"
                dir="ltr"
                aria-label="סכום מדויק בשקלים"
                placeholder="למשל 49.90"
                value={filter.amount.exact}
                onChange={(e) =>
                  onChange({ ...filter, amount: { mode: "exact", exact: e.target.value } })
                }
              />
            ) : (
              <div className="txf-range">
                <label className="txf-field">
                  <span>מ-₪</span>
                  <input
                    ref={firstInputRef}
                    className="txf-input"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    aria-label="סכום מינימלי בשקלים"
                    placeholder="0"
                    value={filter.amount.min}
                    onChange={(e) =>
                      onChange({
                        ...filter,
                        amount: {
                          mode: "range",
                          min: e.target.value,
                          max: filter.amount.mode === "range" ? filter.amount.max : "",
                        },
                      })
                    }
                  />
                </label>
                <label className="txf-field">
                  <span>עד ₪</span>
                  <input
                    className="txf-input"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    aria-label="סכום מקסימלי בשקלים"
                    placeholder="ללא הגבלה"
                    value={filter.amount.max}
                    onChange={(e) =>
                      onChange({
                        ...filter,
                        amount: {
                          mode: "range",
                          min: filter.amount.mode === "range" ? filter.amount.min : "",
                          max: e.target.value,
                        },
                      })
                    }
                  />
                </label>
              </div>
            )}

            {amountErr ? (
              <div className="error txf-err" role="alert">
                {amountErr}
              </div>
            ) : null}
          </div>

          <div className="txf-actions">
            {active ? (
              <button
                type="button"
                className="btn"
                onClick={() => onChange(emptyTxFilter())}
              >
                נקה הכול
              </button>
            ) : (
              <span />
            )}
            <button type="submit" className="btn primary">
              הצג תוצאות
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
