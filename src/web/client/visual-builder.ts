interface DataSourceColumn {
  columnName: string;
  dataxDataType: "TEXT" | "NUMBER" | "DATE" | "CLOB";
}

interface DataSourceOption {
  sourceId: string;
  oracleOwner: string;
  oracleName: string;
  displayName: string;
  columns: DataSourceColumn[];
}

interface VisualJoin {
  joinType: "INNER" | "LEFT" | "WHERE_EQUI";
  leftAlias: string;
  leftColumn: string;
  rightSourceId: string;
  rightOracleOwner: string;
  rightOracleName: string;
  rightAlias: string;
  rightColumn: string;
}

interface VisualColumn {
  tableAlias: string;
  columnName: string;
  columnKey: string;
  displayLabel: string;
  dataxDataType: "TEXT" | "NUMBER" | "DATE" | "CLOB";
  aggregation: "NONE" | "COUNT" | "SUM" | "AVG" | "MIN" | "MAX";
  isDefaultOutput: boolean;
  isSortable: boolean;
}

interface VisualFilterField {
  fieldKey: string;
  tableAlias: string;
  columnName: string;
  displayLabel: string;
  dataxDataType: "TEXT" | "NUMBER" | "DATE" | "CLOB";
  isCaseInsensitive: boolean;
  isLargeInputEnabled?: boolean;
  allowedOperators: string[];
}

interface VisualBaseFilter {
  tableAlias: string;
  columnName: string;
  operator: string;
  value: string;
}

interface VisualParameter {
  paramName: string;
  displayLabel: string;
  dataxDataType: "TEXT" | "NUMBER" | "DATE" | "CLOB";
  isRequired: boolean;
  isMultiValue?: boolean;
  defaultValue: string;
  tableAlias?: string;
  columnName?: string;
  matchType?: "EQ" | "IN" | "GTE" | "LTE";
}

interface VisualSort {
  columnKey: string;
  direction: "ASC" | "DESC";
}

interface VisualDefinition {
  baseTable: { sourceId: string; oracleOwner: string; oracleName: string; alias: string };
  joins: VisualJoin[];
  columns: VisualColumn[];
  filterFields: VisualFilterField[];
  baseFilters: VisualBaseFilter[];
  parameters: VisualParameter[];
  defaultSorts: VisualSort[];
  distinct: boolean;
}

interface BootstrapData {
  step: number;
  dataSources: DataSourceOption[];
  def: VisualDefinition;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function initVisualBuilder(): void {
  const bootEl = document.getElementById("visual-builder-bootstrap");
  const form = document.getElementById("visual-builder-form") as HTMLFormElement | null;
  if (!bootEl || !form) return;

  const boot = JSON.parse(bootEl.textContent || "{}") as BootstrapData;
  const dataSources = boot.dataSources || [];
  const def = boot.def;
  let currentStep = boot.step || 1;

  const jsonInput = form.querySelector<HTMLInputElement>('input[name="visualDefinitionJson"]');
  const stepNav = document.getElementById("vb-step-nav");
  const baseSelect = document.getElementById("vb-base-source") as HTMLSelectElement | null;
  const addJoinBtn = document.getElementById("vb-add-join") as HTMLButtonElement | null;
  const joinsList = document.getElementById("vb-joins-list");
  const availColsEl = document.getElementById("vb-available-columns");
  const selectedColsEl = document.getElementById("vb-selected-columns");
  const addBaseFilterBtn = document.getElementById("vb-add-base-filter");
  const baseFiltersEl = document.getElementById("vb-base-filters-list");
  const filterButtonsEl = document.getElementById("vb-filter-field-buttons");
  const filterFieldsEl = document.getElementById("vb-filter-fields-list");
  const addParamBtn = document.getElementById("vb-add-param");
  const paramsEl = document.getElementById("vb-params-list");
  const distinctCheck = document.getElementById("vb-distinct") as HTMLInputElement | null;
  const addSortBtn = document.getElementById("vb-add-sort");
  const sortsEl = document.getElementById("vb-sorts-list");

  const sourceById = (id: string) => dataSources.find((s) => s.sourceId === id) ?? null;

  const declaredAliases = () => {
    const list = [{ alias: "T0", sourceId: def.baseTable.sourceId }];
    for (const j of def.joins) {
      list.push({ alias: j.rightAlias, sourceId: j.rightSourceId });
    }
    return list;
  };

  const columnsForAlias = (alias: string): DataSourceColumn[] => {
    const entry = declaredAliases().find((a) => a.alias === alias);
    const ds = entry ? sourceById(entry.sourceId) : null;
    return ds ? ds.columns : [];
  };

  const syncJson = () => {
    if (jsonInput) jsonInput.value = JSON.stringify(def);
  };

  const renderSteps = () => {
    for (let s = 1; s <= 6; s++) {
      const panel = document.getElementById(`vb-step-${s}`);
      if (panel) panel.classList.toggle("hidden", s !== currentStep);
    }
    if (stepNav) {
      for (const btn of Array.from(stepNav.querySelectorAll<HTMLButtonElement>("button[data-step]"))) {
        const s = Number(btn.dataset.step);
        btn.className =
          s === currentStep
            ? "px-3 py-1.5 rounded-lg dz-btn-primary text-xs font-semibold"
            : "px-3 py-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-xs";
      }
    }
  };

  const renderJoins = () => {
    if (addJoinBtn) addJoinBtn.disabled = def.joins.length >= 3 || dataSources.length === 0;
    if (!joinsList) return;
    joinsList.innerHTML = "";
    if (def.joins.length === 0) {
      joinsList.appendChild(el("p", "text-xs text-[var(--ink-500)]", "No joins added. Using single base table T0."));
      return;
    }

    def.joins.forEach((join, idx) => {
      const row = el(
        "div",
        "flex flex-wrap items-center gap-2 p-2 rounded-lg border border-[var(--border)] bg-[var(--surface-sunken)]"
      );

      const typeSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)]");
      for (const [val, label] of [
        ["INNER", "INNER JOIN (=)"],
        ["LEFT", "LEFT JOIN (=)"],
        ["WHERE_EQUI", "WHERE EQUI JOIN (=)"],
      ] as const) {
        const opt = el("option", undefined, label);
        opt.value = val;
        opt.selected = join.joinType === val;
        typeSel.appendChild(opt);
      }
      typeSel.addEventListener("change", () => {
        join.joinType = typeSel.value as VisualJoin["joinType"];
        syncJson();
      });

      const rightDsSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)]");
      for (const ds of dataSources) {
        const opt = el("option", undefined, `${ds.displayName} (${ds.oracleOwner}.${ds.oracleName})`);
        opt.value = ds.sourceId;
        opt.selected = ds.sourceId === join.rightSourceId;
        rightDsSel.appendChild(opt);
      }
      rightDsSel.addEventListener("change", () => {
        const ds = sourceById(rightDsSel.value);
        if (!ds) return;
        join.rightSourceId = ds.sourceId;
        join.rightOracleOwner = ds.oracleOwner;
        join.rightOracleName = ds.oracleName;
        join.rightColumn = ds.columns[0]?.columnName ?? "";
        renderAll();
      });

      const aliasBadge = el("span", "font-mono font-semibold", join.rightAlias);
      const onSpan = el("span", undefined, "ON");

      const leftAliasSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono");
      const priorAliases = ["T0", ...def.joins.slice(0, idx).map((j) => j.rightAlias)];
      for (const a of priorAliases) {
        const opt = el("option", undefined, a);
        opt.value = a;
        opt.selected = join.leftAlias === a;
        leftAliasSel.appendChild(opt);
      }
      leftAliasSel.addEventListener("change", () => {
        join.leftAlias = leftAliasSel.value;
        join.leftColumn = columnsForAlias(join.leftAlias)[0]?.columnName ?? "";
        renderAll();
      });

      const leftColSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono");
      for (const c of columnsForAlias(join.leftAlias)) {
        const opt = el("option", undefined, c.columnName);
        opt.value = c.columnName;
        opt.selected = join.leftColumn === c.columnName;
        leftColSel.appendChild(opt);
      }
      leftColSel.addEventListener("change", () => {
        join.leftColumn = leftColSel.value;
        syncJson();
      });

      const eqSpan = el("span", undefined, "=");

      const rightColSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono");
      for (const c of columnsForAlias(join.rightAlias)) {
        const opt = el("option", undefined, c.columnName);
        opt.value = c.columnName;
        opt.selected = join.rightColumn === c.columnName;
        rightColSel.appendChild(opt);
      }
      rightColSel.addEventListener("change", () => {
        join.rightColumn = rightColSel.value;
        syncJson();
      });

      const removeBtn = el("button", "text-[var(--err-600)] hover:underline ml-auto", "Remove");
      removeBtn.type = "button";
      removeBtn.addEventListener("click", () => {
        def.joins.splice(idx, 1);
        def.joins.forEach((j, i) => {
          j.rightAlias = `T${i + 1}`;
        });
        renderAll();
      });

      row.append(typeSel, rightDsSel, aliasBadge, onSpan, leftAliasSel, leftColSel, eqSpan, rightColSel, removeBtn);
      joinsList.appendChild(row);
    });
  };

  const renderColumns = () => {
    if (availColsEl) {
      availColsEl.innerHTML = "";
      for (const a of declaredAliases()) {
        const ds = sourceById(a.sourceId);
        const box = el("div", "border border-[var(--border)] rounded p-2 space-y-1.5");
        box.appendChild(
          el("div", "font-mono font-semibold", `${a.alias} — ${ds ? `${ds.displayName} (${ds.oracleName})` : "Unknown"}`)
        );
        const cols = columnsForAlias(a.alias);
        if (cols.length === 0) {
          box.appendChild(el("p", "text-[var(--ink-500)]", "No introspected columns found. Re-introspect in Admin -> Data Sources."));
        } else {
          const wrap = el("div", "flex flex-wrap gap-1");
          for (const col of cols) {
            const btn = el(
              "button",
              "px-2 py-0.5 rounded-lg border border-[var(--border-strong)] hover:bg-[var(--surface-sunken)] font-mono",
              `+ ${col.columnName}`
            );
            btn.type = "button";
            btn.addEventListener("click", () => {
              const existingKeys = new Set(def.columns.map((c) => c.columnKey.toUpperCase()));
              let key = col.columnName;
              if (existingKeys.has(key.toUpperCase())) {
                key = `${a.alias}_${col.columnName}`;
              }
              if (def.columns.some((c) => c.tableAlias === a.alias && c.columnName === col.columnName)) return;
              def.columns.push({
                tableAlias: a.alias,
                columnName: col.columnName,
                columnKey: key,
                displayLabel: col.columnName,
                dataxDataType: col.dataxDataType,
                aggregation: "NONE",
                isDefaultOutput: true,
                isSortable: true,
              });
              renderAll();
            });
            wrap.appendChild(btn);
          }
          box.appendChild(wrap);
        }
        availColsEl.appendChild(box);
      }
    }

    if (selectedColsEl) {
      selectedColsEl.innerHTML = "";
      if (def.columns.length === 0) {
        selectedColsEl.appendChild(el("p", "text-[var(--ink-500)]", "Click any column on the left to add it."));
      } else {
        def.columns.forEach((col, idx) => {
          const row = el("div", "flex flex-wrap items-center gap-2 p-2 rounded-lg border border-[var(--border)]");
          row.appendChild(el("span", "font-mono font-semibold", `${col.tableAlias}.${col.columnName}`));

          const keyIn = el("input", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono w-28");
          keyIn.type = "text";
          keyIn.value = col.columnKey;
          keyIn.placeholder = "Key";
          keyIn.addEventListener("input", () => {
            col.columnKey = keyIn.value;
            syncJson();
          });

          const lblIn = el("input", "px-2 py-1 rounded-lg border border-[var(--border-strong)] w-28");
          lblIn.type = "text";
          lblIn.value = col.displayLabel;
          lblIn.placeholder = "Label";
          lblIn.addEventListener("input", () => {
            col.displayLabel = lblIn.value;
            syncJson();
          });

          const aggSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)]");
          for (const agg of ["NONE", "COUNT", "SUM", "AVG", "MIN", "MAX"] as const) {
            const opt = el("option", undefined, agg === "NONE" ? "Raw" : agg);
            opt.value = agg;
            opt.selected = (col.aggregation || "NONE") === agg;
            aggSel.appendChild(opt);
          }
          aggSel.addEventListener("change", () => {
            col.aggregation = aggSel.value as VisualColumn["aggregation"];
            syncJson();
          });

          const rmBtn = el("button", "text-[var(--err-600)] ml-auto", "Remove");
          rmBtn.type = "button";
          rmBtn.addEventListener("click", () => {
            def.columns.splice(idx, 1);
            renderAll();
          });

          row.append(keyIn, lblIn, aggSel, rmBtn);
          selectedColsEl.appendChild(row);
        });
      }
    }
  };

  const renderFilters = () => {
    if (baseFiltersEl) {
      baseFiltersEl.innerHTML = "";
      def.baseFilters.forEach((bf, idx) => {
        const row = el("div", "flex flex-wrap items-center gap-2 p-2 rounded-lg border border-[var(--border)]");
        const aliasSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono");
        for (const a of declaredAliases()) {
          const opt = el("option", undefined, a.alias);
          opt.value = a.alias;
          opt.selected = bf.tableAlias === a.alias;
          aliasSel.appendChild(opt);
        }
        aliasSel.addEventListener("change", () => {
          bf.tableAlias = aliasSel.value;
          bf.columnName = columnsForAlias(bf.tableAlias)[0]?.columnName ?? "";
          renderAll();
        });

        const colSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono");
        for (const c of columnsForAlias(bf.tableAlias)) {
          const opt = el("option", undefined, c.columnName);
          opt.value = c.columnName;
          opt.selected = bf.columnName === c.columnName;
          colSel.appendChild(opt);
        }
        colSel.addEventListener("change", () => {
          bf.columnName = colSel.value;
          syncJson();
        });

        const opSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)]");
        for (const op of ["EQ", "NEQ", "GT", "GTE", "LT", "LTE", "IS_NULL", "IS_NOT_NULL"]) {
          const opt = el("option", undefined, op);
          opt.value = op;
          opt.selected = bf.operator === op;
          opSel.appendChild(opt);
        }
        opSel.addEventListener("change", () => {
          bf.operator = opSel.value;
          renderFilters();
          syncJson();
        });

        const valIn = el("input", "px-2 py-1 rounded-lg border border-[var(--border-strong)] w-40");
        valIn.type = "text";
        valIn.value = bf.value ?? "";
        valIn.placeholder = "Bind value";
        valIn.classList.toggle("hidden", bf.operator === "IS_NULL" || bf.operator === "IS_NOT_NULL");
        valIn.addEventListener("input", () => {
          bf.value = valIn.value;
          syncJson();
        });

        const rmBtn = el("button", "text-[var(--err-600)] ml-auto", "Remove");
        rmBtn.type = "button";
        rmBtn.addEventListener("click", () => {
          def.baseFilters.splice(idx, 1);
          renderAll();
        });

        row.append(aliasSel, colSel, opSel, valIn, rmBtn);
        baseFiltersEl.appendChild(row);
      });
    }

    if (filterButtonsEl) {
      filterButtonsEl.innerHTML = "";
      for (const col of def.columns) {
        const btn = el(
          "button",
          "px-2 py-1 rounded-lg border border-[var(--border-strong)] hover:bg-[var(--surface-sunken)]",
          `+ Allow filter on ${col.columnKey}`
        );
        btn.type = "button";
        btn.addEventListener("click", () => {
          if (def.filterFields.some((f) => f.fieldKey === col.columnKey)) return;
          const ops =
            col.dataxDataType === "NUMBER" || col.dataxDataType === "DATE"
              ? ["EQ", "NEQ", "GT", "GTE", "LT", "LTE", "BETWEEN", "IN", "NOT_IN"]
              : ["EQ", "NEQ", "CONTAINS", "STARTS_WITH", "IN", "NOT_IN"];
          def.filterFields.push({
            fieldKey: col.columnKey,
            tableAlias: col.tableAlias,
            columnName: col.columnName,
            displayLabel: col.displayLabel,
            dataxDataType: col.dataxDataType,
            isCaseInsensitive: col.dataxDataType === "TEXT",
            isLargeInputEnabled: false,
            allowedOperators: ops,
          });
          renderAll();
        });
        filterButtonsEl.appendChild(btn);
      }
    }

    if (filterFieldsEl) {
      filterFieldsEl.innerHTML = "";
      def.filterFields.forEach((ff, idx) => {
        const row = el("div", "flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg border border-[var(--border)]");
        const lbl = el("span", "font-medium", `${ff.displayLabel} (${ff.fieldKey})`);

        const controls = el("div", "flex flex-wrap items-center gap-3");

        const mvLbl = el("label", "flex items-center gap-1");
        const mvCb = el("input");
        mvCb.type = "checkbox";
        mvCb.checked = ff.allowedOperators.includes("IN");
        mvCb.addEventListener("change", () => {
          const ops = new Set(ff.allowedOperators);
          if (mvCb.checked) {
            ops.add("IN");
            ops.add("NOT_IN");
          } else {
            ops.delete("IN");
            ops.delete("NOT_IN");
          }
          ff.allowedOperators = [...ops];
          syncJson();
        });
        mvLbl.append(mvCb, document.createTextNode(" Multi-Value (IN / NOT IN)"));

        const lgLbl = el("label", "flex items-center gap-1");
        const lgCb = el("input");
        lgCb.type = "checkbox";
        lgCb.checked = Boolean(ff.isLargeInputEnabled);
        lgCb.addEventListener("change", () => {
          ff.isLargeInputEnabled = lgCb.checked;
          const ops = new Set(ff.allowedOperators);
          if (lgCb.checked) ops.add("LARGE_LIST");
          else ops.delete("LARGE_LIST");
          ff.allowedOperators = [...ops];
          syncJson();
        });
        lgLbl.append(lgCb, document.createTextNode(" Large List"));

        const rmBtn = el("button", "text-[var(--err-600)]", "Remove");
        rmBtn.type = "button";
        rmBtn.addEventListener("click", () => {
          def.filterFields.splice(idx, 1);
          renderAll();
        });
        controls.append(mvLbl, lgLbl, rmBtn);
        row.append(lbl, controls);
        filterFieldsEl.appendChild(row);
      });
    }
  };

  const renderParams = () => {
    if (!paramsEl) return;
    paramsEl.innerHTML = "";
    const allAliases = [def.baseTable.alias, ...def.joins.map((j) => j.rightAlias)];
    def.parameters.forEach((p, idx) => {
      const row = el("div", "flex flex-wrap items-center gap-2 p-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface)]");

      const colSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono");
      const unboundOpt = el("option", undefined, "(Custom / Unbound)");
      unboundOpt.value = "";
      unboundOpt.selected = !p.tableAlias || !p.columnName;
      colSel.appendChild(unboundOpt);

      for (const alias of allAliases) {
        for (const c of columnsForAlias(alias)) {
          const val = `${alias}.${c.columnName}`;
          const opt = el("option", undefined, val);
          opt.value = val;
          opt.selected = p.tableAlias === alias && p.columnName === c.columnName;
          colSel.appendChild(opt);
        }
      }
      colSel.addEventListener("change", () => {
        if (!colSel.value) {
          p.tableAlias = undefined;
          p.columnName = undefined;
          syncJson();
          return;
        }
        const [alias, colName] = colSel.value.split(".");
        p.tableAlias = alias;
        p.columnName = colName;
        const colMeta = columnsForAlias(alias!).find((c) => c.columnName === colName);
        if (colMeta) {
          p.dataxDataType = colMeta.dataxDataType;
          if (!p.displayLabel || p.displayLabel.startsWith("Parameter ")) {
            p.displayLabel = colMeta.columnName;
          }
          if (!p.paramName || p.paramName.startsWith("P_PARAM_")) {
            p.paramName = `P_${colMeta.columnName.replace(/[^A-Za-z0-9_]/g, "_")}`;
          }
        }
        renderParams();
        syncJson();
      });

      const matchSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)]");
      const matchOptions: Array<{ value: NonNullable<VisualParameter["matchType"]>; label: string }> = [
        { value: "EQ", label: "Equals (=)" },
        { value: "IN", label: "Multi-Value List (IN)" },
        { value: "GTE", label: "From / >= " },
        { value: "LTE", label: "To / <=" },
      ];
      const currentMatch = p.matchType ?? (p.isMultiValue ? "IN" : "EQ");
      for (const mo of matchOptions) {
        const opt = el("option", undefined, mo.label);
        opt.value = mo.value;
        opt.selected = currentMatch === mo.value;
        matchSel.appendChild(opt);
      }
      matchSel.addEventListener("change", () => {
        const val = matchSel.value as NonNullable<VisualParameter["matchType"]>;
        p.matchType = val;
        p.isMultiValue = val === "IN";
        renderParams();
        syncJson();
      });

      const nameIn = el("input", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono w-32");
      nameIn.value = p.paramName;
      nameIn.placeholder = "Param Name";
      nameIn.addEventListener("input", () => {
        p.paramName = nameIn.value;
        syncJson();
      });

      const lblIn = el("input", "px-2 py-1 rounded-lg border border-[var(--border-strong)] w-36");
      lblIn.value = p.displayLabel;
      lblIn.placeholder = "Display Label";
      lblIn.addEventListener("input", () => {
        p.displayLabel = lblIn.value;
        syncJson();
      });

      const typeSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)]");
      for (const t of ["TEXT", "NUMBER", "DATE"] as const) {
        const opt = el("option", undefined, t);
        opt.value = t;
        opt.selected = p.dataxDataType === t;
        typeSel.appendChild(opt);
      }
      typeSel.addEventListener("change", () => {
        p.dataxDataType = typeSel.value as VisualParameter["dataxDataType"];
        syncJson();
      });

      const reqLbl = el("label", "flex items-center gap-1");
      const reqCb = el("input");
      reqCb.type = "checkbox";
      reqCb.checked = p.isRequired;
      reqCb.addEventListener("change", () => {
        p.isRequired = reqCb.checked;
        syncJson();
      });
      reqLbl.append(reqCb, document.createTextNode(" Required"));

      const mvLbl = el("label", "flex items-center gap-1");
      const mvCb = el("input");
      mvCb.type = "checkbox";
      mvCb.checked = Boolean(p.isMultiValue);
      mvCb.addEventListener("change", () => {
        p.isMultiValue = mvCb.checked;
        if (mvCb.checked && (!p.matchType || p.matchType === "EQ")) {
          p.matchType = "IN";
        } else if (!mvCb.checked && p.matchType === "IN") {
          p.matchType = "EQ";
        }
        renderParams();
        syncJson();
      });
      mvLbl.append(mvCb, document.createTextNode(" Multi-Value"));

      const defIn = el("input", "px-2 py-1 rounded-lg border border-[var(--border-strong)] w-32");
      defIn.value = p.defaultValue ?? "";
      defIn.placeholder = "Default";
      defIn.addEventListener("input", () => {
        p.defaultValue = defIn.value;
        syncJson();
      });

      const rmBtn = el("button", "text-[var(--err-600)] ml-auto", "Remove");
      rmBtn.type = "button";
      rmBtn.addEventListener("click", () => {
        def.parameters.splice(idx, 1);
        renderAll();
      });

      row.append(colSel, matchSel, lblIn, nameIn, typeSel, reqLbl, mvLbl, defIn, rmBtn);
      paramsEl.appendChild(row);
    });
  };

  const renderSorts = () => {
    if (distinctCheck) distinctCheck.checked = Boolean(def.distinct);
    if (!sortsEl) return;
    sortsEl.innerHTML = "";
    def.defaultSorts.forEach((s, idx) => {
      const row = el("div", "flex items-center gap-2 p-2 rounded-lg border border-[var(--border)]");
      const colSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)] font-mono");
      for (const col of def.columns) {
        const opt = el("option", undefined, col.columnKey);
        opt.value = col.columnKey;
        opt.selected = s.columnKey === col.columnKey;
        colSel.appendChild(opt);
      }
      colSel.addEventListener("change", () => {
        s.columnKey = colSel.value;
        syncJson();
      });

      const dirSel = el("select", "px-2 py-1 rounded-lg border border-[var(--border-strong)]");
      for (const d of ["ASC", "DESC"] as const) {
        const opt = el("option", undefined, d);
        opt.value = d;
        opt.selected = s.direction === d;
        dirSel.appendChild(opt);
      }
      dirSel.addEventListener("change", () => {
        s.direction = dirSel.value as "ASC" | "DESC";
        syncJson();
      });

      const rmBtn = el("button", "text-[var(--err-600)] ml-auto", "Remove");
      rmBtn.type = "button";
      rmBtn.addEventListener("click", () => {
        def.defaultSorts.splice(idx, 1);
        renderAll();
      });

      row.append(colSel, dirSel, rmBtn);
      sortsEl.appendChild(row);
    });
  };

  const renderAll = () => {
    renderSteps();
    renderJoins();
    renderColumns();
    renderFilters();
    renderParams();
    renderSorts();
    syncJson();
  };

  stepNav?.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-step]");
    if (!btn) return;
    currentStep = Number(btn.dataset.step) || 1;
    renderSteps();
  });

  baseSelect?.addEventListener("change", () => {
    const ds = sourceById(baseSelect.value);
    if (!ds) return;
    def.baseTable.sourceId = ds.sourceId;
    def.baseTable.oracleOwner = ds.oracleOwner;
    def.baseTable.oracleName = ds.oracleName;
    renderAll();
  });

  addJoinBtn?.addEventListener("click", () => {
    if (def.joins.length >= 3 || dataSources.length === 0) return;
    const ds = dataSources.find((s) => s.sourceId !== def.baseTable.sourceId) ?? dataSources[0]!;
    const idx = def.joins.length + 1;
    def.joins.push({
      joinType: "INNER",
      leftAlias: "T0",
      leftColumn: columnsForAlias("T0")[0]?.columnName ?? "",
      rightSourceId: ds.sourceId,
      rightOracleOwner: ds.oracleOwner,
      rightOracleName: ds.oracleName,
      rightAlias: `T${idx}`,
      rightColumn: ds.columns[0]?.columnName ?? "",
    });
    renderAll();
  });

  addBaseFilterBtn?.addEventListener("click", () => {
    def.baseFilters.push({
      tableAlias: "T0",
      columnName: columnsForAlias("T0")[0]?.columnName ?? "",
      operator: "EQ",
      value: "",
    });
    renderAll();
  });

  addParamBtn?.addEventListener("click", () => {
    def.parameters.push({
      paramName: `P_PARAM_${def.parameters.length + 1}`,
      displayLabel: `Parameter ${def.parameters.length + 1}`,
      dataxDataType: "TEXT",
      isRequired: false,
      isMultiValue: false,
      defaultValue: "",
    });
    renderAll();
  });

  distinctCheck?.addEventListener("change", () => {
    def.distinct = distinctCheck.checked;
    syncJson();
  });

  addSortBtn?.addEventListener("click", () => {
    const first = def.columns[0];
    if (!first) return;
    def.defaultSorts.push({ columnKey: first.columnKey, direction: "ASC" });
    renderAll();
  });

  renderAll();
}

document.addEventListener("DOMContentLoaded", initVisualBuilder);
