import { EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { sql, StandardSQL } from "@codemirror/lang-sql";

/**
 * Mounts vanilla CodeMirror 6 on any `[data-sql-editor]` element that has not
 * already been initialized. Because #sql-editor lives outside HTMX-swapped
 * panels, undo history and cursor position survive Describe/Test swaps.
 */
function mountEditors(root: Document | Element = document): void {
  const containers = Array.from(root.querySelectorAll<HTMLElement>("[data-sql-editor]"));
  for (const container of containers) {
    if (container.dataset.cmMounted === "true") continue;
    const targetSelector = container.dataset.targetInput;
    const textarea = targetSelector ? document.querySelector<HTMLTextAreaElement>(targetSelector) : null;
    const readOnly = container.dataset.readonly === "true";
    const initialDoc = textarea ? textarea.value : container.dataset.initialSql ?? "";

    const extensions = [
      lineNumbers(),
      history(),
      keymap.of([...defaultKeymap, ...historyKeymap]),
      sql({ dialect: StandardSQL }),
      EditorView.editable.of(!readOnly),
      EditorView.updateListener.of((update) => {
        if (update.docChanged && textarea) {
          textarea.value = update.state.doc.toString();
        }
      }),
      EditorView.theme({
        "&": { fontSize: "13px", border: "1px solid #d6d3ce", borderRadius: "6px", backgroundColor: "#ffffff" },
        ".cm-scroller": { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", minHeight: "260px" },
      }),
    ];

    new EditorView({
      state: EditorState.create({ doc: initialDoc, extensions }),
      parent: container,
    });
    container.dataset.cmMounted = "true";
  }
}

function initSqlBuilderControls(): void {
  const tabNav = document.getElementById("sql-tab-nav");
  const descTab = document.getElementById("sql-tab-describe");
  const testTab = document.getElementById("sql-tab-test");
  if (tabNav && descTab && testTab) {
    tabNav.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-tab]");
      if (!btn) return;
      const active = btn.dataset.tab;
      descTab.classList.toggle("hidden", active !== "describe");
      testTab.classList.toggle("hidden", active !== "test");
      for (const b of Array.from(tabNav.querySelectorAll<HTMLButtonElement>("button[data-tab]"))) {
        b.className =
          b.dataset.tab === active
            ? "px-3 py-1 rounded-lg dz-btn-primary text-xs font-semibold"
            : "px-3 py-1 rounded-lg border border-[var(--border)] text-xs";
      }
    });
  }

  const addParamBtn = document.getElementById("sql-add-param");
  const paramsList = document.getElementById("sql-params-list");
  if (addParamBtn && paramsList) {
    let nextParamIdx = paramsList.querySelectorAll("[data-param-row]").length;
    addParamBtn.addEventListener("click", () => {
      const idx = nextParamIdx++;
      const row = document.createElement("div");
      row.setAttribute("data-param-row", "true");
      row.className = "flex flex-wrap items-center gap-2 p-2 rounded-lg border border-[var(--border)] bg-[var(--accent-050)]/40 text-xs";
      row.innerHTML = `
        <input type="text" name="parameters[${idx}][paramName]" value="P_PARAM_${idx + 1}" placeholder="PARAM_NAME" class="px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono w-28" />
        <input type="text" name="parameters[${idx}][displayLabel]" value="Parameter ${idx + 1}" placeholder="Display Label" class="px-2 py-1 rounded-lg border border-[var(--border-strong)] w-32" />
        <select name="parameters[${idx}][dataxDataType]" class="px-2 py-1 rounded-lg border border-[var(--border-strong)]">
          <option value="TEXT">TEXT</option>
          <option value="NUMBER">NUMBER</option>
          <option value="DATE">DATE</option>
        </select>
        <label class="flex items-center gap-1"><input type="checkbox" name="parameters[${idx}][isRequired]" /> Required</label>
        <label class="flex items-center gap-1 font-medium text-[var(--accent-700)]"><input type="checkbox" name="parameters[${idx}][isMultiValue]" /> Multi-Value</label>
        <input type="text" name="parameters[${idx}][defaultValue]" placeholder="Default" class="px-2 py-1 rounded-lg border border-[var(--border-strong)] w-24" />
        <button type="button" class="sql-remove-param text-[var(--err-600)] ml-auto">Remove</button>
      `;
      paramsList.appendChild(row);
    });

    paramsList.addEventListener("click", (e) => {
      const rm = (e.target as HTMLElement).closest(".sql-remove-param");
      if (!rm) return;
      rm.closest("[data-param-row]")?.remove();
    });
  }
}

document.addEventListener("DOMContentLoaded", () => {
  mountEditors();
  initSqlBuilderControls();
});
document.addEventListener("htmx:load", (evt) => {
  const detail = (evt as CustomEvent<{ elt?: Element }>).detail;
  if (detail?.elt) mountEditors(detail.elt);
});
