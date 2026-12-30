// Writes Excel workbooks (Office Open XML) in the browser, without a library: sheets with tables,
// styles, formulas and links, and charts that Excel can edit. It knows nothing about the weather:
// what goes in each sheet is in book.js. Tested in tests/xlsx.test.mjs.

const enc = new TextEncoder();
const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", DRAW = "http://schemas.openxmlformats.org/drawingml/2006";

/** 0 is A, 26 is AA */
export function letter(i) { let s = ""; for (let n = i + 1; n; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; }
/** Address in another sheet, as in 'Chuva por mês'!$B$4:$B$9. Rows count from 1 and columns from 0. */
export const range = (sheet, c1, r1, c2 = c1, r2 = r1) => `'${sheet.replaceAll("'", "''")}'!$${letter(c1)}$${r1}${c1 === c2 && r1 === r2 ? "" : `:$${letter(c2)}$${r2}`}`;
/** Days since the origin of Excel. Its calendar is wrong before March 1900, so those dates are null. */
export const serial = (iso) => (iso < "1900-03-01" ? null : Math.round(Date.parse(`${iso.slice(0, 10)}T00:00Z`) / 864e5) + 25569);

// ------------------------------------------------------------------------- zip

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (bytes) => { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
async function deflate(bytes) {
  try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()); } catch { return null; } // old browser: stored as it is
}
/** Bytes of numbers with 2 or 4 bytes each, as [value, size]. */
const pack = (list) => { const out = new DataView(new ArrayBuffer(list.reduce((a, [, n]) => a + n, 0))); let i = 0; for (const [v, n] of list) { if (n === 2) out.setUint16(i, v, true); else out.setUint32(i, v, true); i += n; } return new Uint8Array(out.buffer); };
/** `files`: [[path, text]] */
export async function zip(files) {
  const parts = [], central = [], date = new Date(), time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1), day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  let at = 0;
  for (const [path, text] of files) {
    const name = enc.encode(path), raw = enc.encode(text), small = await deflate(raw), body = small ?? raw;
    const fields = [[20, 2], [0, 2], [small ? 8 : 0, 2], [time, 2], [day, 2], [crc32(raw), 4], [body.length, 4], [raw.length, 4], [name.length, 2], [0, 2]];
    parts.push(pack([[0x04034b50, 4], ...fields]), name, body);
    central.push(pack([[0x02014b50, 4], [20, 2], ...fields, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]), name);
    at += 30 + name.length + body.length;
  }
  const size = central.reduce((a, b) => a + b.length, 0);
  central.push(pack([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2]]));
  return new Blob([...parts, ...central], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

// ---------------------------------------------------------------------- styles

/** Each style is {fmt, bold, italic, size, color, fill, h, v, indent, wrap, line, under}. */
function styleSheet(styles) {
  const fonts = [], fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"], formats = [], index = new Map(), xfs = [];
  const put = (list, x) => { const i = list.indexOf(x); return i >= 0 ? i : list.push(x) - 1; };
  const font = (s) => `<font>${s.bold ? "<b/>" : ""}${s.italic ? "<i/>" : ""}${s.under ? "<u/>" : ""}<sz val="${s.size ?? 11}"/><color rgb="FF${s.color ?? "1A1A1A"}"/><name val="Calibri"/><family val="2"/></font>`;
  for (const [name, s] of [["", {}], ...Object.entries(styles)]) {
    const f = put(fonts, font(s)), b = s.fill ? put(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const l = s.line ? put(borders, `<border><left/><right/><top/><bottom style="thin"><color rgb="FF${s.line}"/></bottom><diagonal/></border>`) : 0, n = !s.fmt ? 0 : 164 + put(formats, s.fmt);
    const align = s.h || s.v || s.wrap ? `<alignment${s.h ? ` horizontal="${s.h}"` : ""} vertical="${s.v ?? "center"}"${s.wrap ? ' wrapText="1"' : ""}${s.indent ? ` indent="${s.indent}"` : ""}/>` : "";
    index.set(name, xfs.length);
    xfs.push(`<xf numFmtId="${n}" fontId="${f}" fillId="${b}" borderId="${l}" xfId="0"${n ? ' applyNumberFormat="1"' : ""} applyFont="1"${b ? ' applyFill="1"' : ""}${l ? ' applyBorder="1"' : ""}${align ? ` applyAlignment="1">${align}</xf>` : "/>"}`);
  }
  const list = (tag, l) => `<${tag} count="${l.length}">${l.join("")}</${tag}>`;
  return { index, text: `${HEAD}<styleSheet xmlns="${MAIN}">${formats.length ? list("numFmts", formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(f)}"/>`)) : ""}${list("fonts", fonts)}${list("fills", fills)}${list("borders", borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list("cellXfs", xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>` };
}

// ---------------------------------------------------------------------- charts

const text = (s, size, bold = false, color = "404040") => `<a:bodyPr/><a:p><a:pPr><a:defRPr sz="${size}" b="${+bold}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:defRPr></a:pPr>${s === null ? '<a:endParaRPr lang="pt-PT"/>' : `<a:r><a:rPr lang="pt-PT" sz="${size}" b="${+bold}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr><a:t>${xml(s)}</a:t></a:r>`}</a:p>`;
const title = (s, size, bold) => `<c:title><c:tx><c:rich>${text(s, size, bold)}</c:rich></c:tx><c:overlay val="0"/></c:title>`;
const line = (color, width = 9525, dash = "") => `<a:ln w="${width}" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill>${dash ? `<a:prstDash val="${dash}"/>` : ""}<a:round/></a:ln>`;
const cached = (values, tag) => `<c:${tag}>${tag === "numCache" ? "<c:formatCode>General</c:formatCode>" : ""}<c:ptCount val="${values.length}"/>${values.map((v, i) => (v === null ? "" : `<c:pt idx="${i}"><c:v>${xml(v)}</c:v></c:pt>`)).join("")}</c:${tag}>`;
/** Bars always start at zero. A line of temperature starts near its lowest value, to be read better. */
function limits(c) {
  const all = c.series.flatMap((s) => s.values).filter((v) => v !== null), low = Math.min(...all), high = Math.max(...all);
  if (!all.length) return "";
  if (c.kind !== "line" || c.unit !== "°C") return low >= 0 ? '<c:min val="0"/>' : "";
  const step = high - low > 12 ? 5 : 1;
  return `<c:max val="${(Math.floor(high / step) + 1) * step}"/><c:min val="${(Math.ceil(low / step) - 1) * step}"/>`;
}
/** `chart`: {kind: "column" | "bar" | "line", title, unit, axis, series: [{name, nameRef, cats, catsRef, values, ref, color, dash, marker}], legend} */
export function chartXml(c) {
  const bar = c.kind !== "line", many = c.series[0].cats.length, flat = c.kind === "bar";
  const series = c.series.map((s, i) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${xml(s.nameRef)}</c:f>${cached([s.name], "strCache")}</c:strRef></c:tx>
<c:spPr>${bar ? `<a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill>` : line(s.color, 22225, s.dash)}</c:spPr>${bar ? '<c:invertIfNegative val="0"/>' : `<c:marker><c:symbol val="${s.marker ?? "circle"}"/><c:size val="${many > 60 ? 3 : 6}"/><c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill>${line(s.color)}</c:spPr></c:marker>`}
<c:cat><c:strRef><c:f>${xml(s.catsRef)}</c:f>${cached(s.cats, "strCache")}</c:strRef></c:cat><c:val><c:numRef><c:f>${xml(s.ref)}</c:f>${cached(s.values, "numCache")}</c:numRef></c:val>${bar ? "" : '<c:smooth val="0"/>'}</c:ser>`).join("");
  const skip = flat ? 1 : Math.max(1, Math.ceil(many / 16)), axisText = `<c:txPr>${text(null, 900)}</c:txPr>`, grid = `<c:majorGridlines><c:spPr>${line("D9D9D9")}</c:spPr></c:majorGridlines>`;
  return `${HEAD}<c:chartSpace xmlns:c="${DRAW}/chart" xmlns:a="${DRAW}/main" xmlns:r="${REL}"><c:date1904 val="0"/><c:lang val="pt-PT"/><c:roundedCorners val="0"/><c:chart>${title(c.title, 1300, true)}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>
${bar ? `<c:barChart><c:barDir val="${flat ? "bar" : "col"}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="${many > 60 ? 30 : 60}"/><c:axId val="111"/><c:axId val="222"/></c:barChart>` : `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="111"/><c:axId val="222"/></c:lineChart>`}
<c:catAx><c:axId val="111"/><c:scaling><c:orientation val="${flat ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${flat ? "l" : "b"}"/>${c.axis ? title(c.axis, 1000, false) : ""}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr>${line("808080")}</c:spPr>${axisText}<c:crossAx val="222"/><c:crosses val="${bar ? "autoZero" : "min"}"/><c:auto val="0"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:tickLblSkip val="${skip}"/><c:noMultiLvlLbl val="1"/></c:catAx>
<c:valAx><c:axId val="222"/><c:scaling><c:orientation val="minMax"/>${limits(c)}</c:scaling><c:delete val="0"/><c:axPos val="${flat ? "b" : "l"}"/>${grid}${title(c.unit, 1000, false)}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="${flat ? "high" : "nextTo"}"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${axisText}<c:crossAx val="111"/><c:crosses val="min"/><c:crossBetween val="between"/></c:valAx>
<c:spPr><a:noFill/></c:spPr></c:plotArea>${c.series.length > 1 ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/><c:txPr>${text(null, 1000)}</c:txPr></c:legend>` : ""}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>${line("BFBFBF")}</c:spPr></c:chartSpace>`;
}

// -------------------------------------------------------------------- workbook

const types = { sheet: "worksheet", drawing: "drawing", chart: "chart", table: "table", styles: "styles", strings: "sharedStrings" };
const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type.includes("/") ? type : `${REL}/${types[type]}`}" Target="${target}"/>`).join("")}</Relationships>`;

/** Makes the file. `book`: {title, subject, styles, sheets}. Each sheet:
 *  {name, rows, widths, heights, freeze: [rows, columns], tables: [{name, row, columns, count}], charts, grid, landscape, repeat, tab}
 *  A cell is null, a number, a text, or {v, s: name of the style, f: formula, to: sheet or address of a link, tip}. */
export async function workbook(book) {
  const style = styleSheet(book.styles ?? {}), strings = new Map(), files = [], kinds = [], names = [];
  const str = (t) => { if (!strings.has(t)) strings.set(t, strings.size); return strings.get(t); };
  let tables = 0, charts = 0, drawings = 0;
  book.sheets.forEach((sheet, k) => {
    const links = [], own = [], merged = sheet.rows.map((row, i) => {
      const r = i + 1, cells = row.map((raw, j) => {
        const c = raw !== null && typeof raw === "object" ? raw : { v: raw }, v = c.v ?? null, id = c.s === undefined ? 0 : style.index.get(c.s);
        if (id === undefined) throw new Error(`Estilo desconhecido: ${c.s}`);
        const at = `${letter(j)}${r}`, s = id ? ` s="${id}"` : "";
        if (c.to) links.push([at, c.to, c.tip ?? ""]);
        if (c.f) return `<c r="${at}"${s}${typeof v === "string" ? ' t="str"' : ""}><f>${xml(c.f)}</f>${v === null ? "" : `<v>${xml(v)}</v>`}</c>`;
        if (v === null || v === "" || Number.isNaN(v)) return id ? `<c r="${at}"${s}/>` : "";
        return typeof v === "number" ? `<c r="${at}"${s}><v>${v}</v></c>` : `<c r="${at}"${s} t="s"><v>${str(v)}</v></c>`;
      }).join("");
      const h = sheet.heights?.[i];
      return cells || h ? `<row r="${r}"${h ? ` ht="${h}" customHeight="1"` : ""}>${cells}</row>` : "";
    }).join("");
    const web = links.filter(([, to]) => /^https?:/.test(to)), [fr, fc] = sheet.freeze ?? [0, 0], pane = fr && fc ? "bottomRight" : fr ? "bottomLeft" : "topRight";
    const hyper = links.map(([at, to, tip]) => { const w = web.findIndex((l) => l[0] === at); return `<hyperlink ref="${at}" ${w >= 0 ? `r:id="rId${w + 1}"` : `location="${xml(to)}"`}${tip ? ` tooltip="${xml(tip)}"` : ""}/>`; }).join("");
    own.push(...web.map(([, to]) => ["hyperlink", to]));
    let drawing = "", parts = "";
    if (sheet.charts?.length) {
      const d = ++drawings, list = [];
      const anchors = sheet.charts.map((c, i) => {
        const n = ++charts;
        files.push([`xl/charts/chart${n}.xml`, chartXml(c)]);
        kinds.push([`/xl/charts/chart${n}.xml`, "application/vnd.openxmlformats-officedocument.drawingml.chart+xml"]);
        list.push(["chart", `../charts/chart${n}.xml`]);
        return `<xdr:twoCellAnchor><xdr:from><xdr:col>${c.at[0]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.at[1]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${c.at[2]}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${c.at[3]}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="${xml(`Gráfico ${i + 1}`)}" title="${xml(c.title)}" descr="${xml(c.alt)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${DRAW}/chart"><c:chart xmlns:c="${DRAW}/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
      }).join("");
      files.push([`xl/drawings/drawing${d}.xml`, `${HEAD}<xdr:wsDr xmlns:xdr="${DRAW}/spreadsheetDrawing" xmlns:a="${DRAW}/main" xmlns:r="${REL}">${anchors}</xdr:wsDr>`], [`xl/drawings/_rels/drawing${d}.xml.rels`, rels(list)]);
      kinds.push([`/xl/drawings/drawing${d}.xml`, "application/vnd.openxmlformats-officedocument.drawing+xml"]);
      own.push(["drawing", `../drawings/drawing${d}.xml`]);
      drawing = `<drawing r:id="rId${own.length}"/>`;
    }
    for (const t of sheet.tables ?? []) if (t.count) {
      const n = ++tables, ref = `A${t.row}:${letter(t.columns.length - 1)}${t.row + t.count}`;
      if (new Set(t.columns.map((c) => c.toLowerCase())).size !== t.columns.length) throw new Error(`Colunas repetidas em ${t.name}`);
      files.push([`xl/tables/table${n}.xml`, `${HEAD}<table xmlns="${MAIN}" id="${n}" name="${t.name}" displayName="${t.name}" ref="${ref}" totalsRowShown="0"${t.about ? ` comment="${xml(t.about)}"` : ""}><autoFilter ref="${ref}"/><tableColumns count="${t.columns.length}">${t.columns.map((c, i) => `<tableColumn id="${i + 1}" name="${xml(c).replaceAll("\n", "_x000a_")}"/>`).join("")}</tableColumns><tableStyleInfo showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/></table>`]);
      kinds.push([`/xl/tables/table${n}.xml`, "application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"]);
      own.push(["table", `../tables/table${n}.xml`]);
      parts += `<tablePart r:id="rId${own.length}"/>`;
    }
    const wide = Math.max(1, ...sheet.rows.map((r) => r.length)), count = (parts.match(/<tablePart /g) ?? []).length;
    files.push([`xl/worksheets/sheet${k + 1}.xml`, `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetPr>${sheet.tab ? `<tabColor rgb="FF${sheet.tab}"/>` : ""}<pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${letter(wide - 1)}${Math.max(1, sheet.rows.length)}"/><sheetViews><sheetView${sheet.grid === false ? ' showGridLines="0"' : ""}${k ? "" : ' tabSelected="1"'} workbookViewId="0">${fr || fc ? `<pane${fc ? ` xSplit="${fc}"` : ""}${fr ? ` ySplit="${fr}"` : ""} topLeftCell="${letter(fc)}${fr + 1}" activePane="${pane}" state="frozen"/><selection pane="${pane}" activeCell="${letter(fc)}${fr + 1}" sqref="${letter(fc)}${fr + 1}"/>` : '<selection activeCell="A1" sqref="A1"/>'}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${sheet.widths?.length ? `<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : ""}<sheetData>${merged}</sheetData>${hyper ? `<hyperlinks>${hyper}</hyperlinks>` : ""}<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${sheet.landscape === false ? "portrait" : "landscape"}" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;L${xml(book.title.replaceAll("&", "&&"))}&amp;R&amp;A, &amp;P/&amp;N</oddFooter></headerFooter>${drawing}${parts ? `<tableParts count="${count}">${parts}</tableParts>` : ""}</worksheet>`]);
    kinds.push([`/xl/worksheets/sheet${k + 1}.xml`, "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"]);
    if (own.length) files.push([`xl/worksheets/_rels/sheet${k + 1}.xml.rels`, `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${own.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${xml(target)}"${type === "hyperlink" ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`]);
    if (sheet.repeat) names.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${k}">${xml(`'${sheet.name.replaceAll("'", "''")}'!$${sheet.repeat[0]}:$${sheet.repeat[1]}`)}</definedName>`);
  });
  const now = new Date().toISOString().replace(/\.\d+/, ""), n = book.sheets.length;
  files.unshift(["[Content_Types].xml", `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${kinds.map(([p, t]) => `<Override PartName="${p}" ContentType="${t}"/>`).join("")}</Types>`],
    ["_rels/.rels", rels([[`${REL}/officeDocument`, "xl/workbook.xml"], ["http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]])],
    ["docProps/core.xml", `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(book.title)}</dc:title><dc:subject>${xml(book.subject ?? "")}</dc:subject><dc:creator>PT Meteo Watch</dc:creator><dc:language>pt-PT</dc:language><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created></cp:coreProperties>`],
    ["xl/workbook.xml", `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="15000" tabRatio="850"/></bookViews><sheets>${book.sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${names.length ? `<definedNames>${names.join("")}</definedNames>` : ""}<calcPr calcId="191029"/></workbook>`],
    ["xl/_rels/workbook.xml.rels", rels([...book.sheets.map((_, i) => ["sheet", `worksheets/sheet${i + 1}.xml`]), ["styles", "styles.xml"], ["strings", "sharedStrings.xml"]])],
    ["xl/styles.xml", style.text], ["xl/sharedStrings.xml", `${HEAD}<sst xmlns="${MAIN}" uniqueCount="${strings.size}">${[...strings.keys()].map((t) => `<si><t xml:space="preserve">${xml(t)}</t></si>`).join("")}</sst>`]);
  return zip(files);
}
