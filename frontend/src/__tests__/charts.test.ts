// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { barChart, donut, lineChart } from "../insights/charts";

function parseSvg(html: string): SVGSVGElement {
  const wrap = document.createElement("div");
  wrap.innerHTML = html;
  return wrap.querySelector("svg")!;
}

describe("SVG chart RTL labels", () => {
  it("resets letter-spacing and marks Hebrew month labels in barChart as RTL plaintext", () => {
    const labels = ["ינו׳", "מרץ", "דצמ׳"];
    const svg = parseSvg(
      barChart({
        labels,
        tips: labels,
        series: [[10000, 20000, 3900000]],
        colors: ["var(--brand)"],
        highlight: new Set([2]),
      }),
    );
    expect(svg.style.letterSpacing).toBe("normal");
    const texts = [...svg.querySelectorAll("text")];
    const axisLabels = texts.filter((t) => labels.includes(t.textContent ?? ""));
    expect(axisLabels).toHaveLength(labels.length);
    for (const t of axisLabels) {
      expect(t.getAttribute("direction")).toBe("rtl");
      expect(t.getAttribute("style")).toContain("unicode-bidi:plaintext");
    }
  });

  it("resets letter-spacing and marks axis labels in lineChart as RTL plaintext", () => {
    const labels = ["ינו׳", "פבר׳", "מרץ"];
    const svg = parseSvg(lineChart([100, 200, 300], labels, "var(--brand)", undefined, 1));
    expect(svg.style.letterSpacing).toBe("normal");
    const texts = [...svg.querySelectorAll("text")];
    expect(texts).toHaveLength(labels.length);
    for (const t of texts) {
      expect(t.getAttribute("direction")).toBe("rtl");
      expect(t.getAttribute("style")).toContain("unicode-bidi:plaintext");
    }
  });

  it("resets letter-spacing on donut SVGs so Hebrew captions are not reversed in Safari", () => {
    const svg = parseSvg(donut([{ value: 100, color: "#007aff" }], { title: "הוצאות", total: "₪1" }));
    expect(svg.style.letterSpacing).toBe("normal");
  });
});
