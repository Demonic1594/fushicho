typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-math-notation",
  name: "Math notation",
  description: "Shows TeX formulas in messages, such as $x^2 \\le \\pi$, as signs you can read.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Math Notation", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    const MOST = 1500; // characters of one formula
    const FORMULA = /\$\$([^$]+)\$\$|\\\[([^\\]*(?:\\(?!\])[^\\]*)*)\\\]|\\\(([^\\]*(?:\\(?!\))[^\\]*)*)\\\)|\$(?![\s$])([^$\n]+)\$/g;
    const KEPT = /(https?:\/\/\S+|<[^>\n]{1,100}>)/;
    const SIGNS = {};
    ("alpha α beta β gamma γ delta δ epsilon ε varepsilon ε zeta ζ eta η theta θ vartheta ϑ iota ι kappa κ lambda λ mu μ nu ν xi ξ pi π rho ρ sigma σ varsigma ς tau τ upsilon υ phi φ varphi φ chi χ psi ψ omega ω Gamma Γ Delta Δ Theta Θ Lambda Λ Xi Ξ Pi Π Sigma Σ Upsilon Υ Phi Φ Psi Ψ Omega Ω " +
      "times × div ÷ pm ± mp ∓ cdot · ast ∗ star ⋆ circ ∘ bullet • leq ≤ le ≤ geq ≥ ge ≥ neq ≠ ne ≠ approx ≈ equiv ≡ sim ∼ simeq ≃ cong ≅ propto ∝ ll ≪ gg ≫ infty ∞ partial ∂ nabla ∇ sum ∑ prod ∏ int ∫ iint ∬ iiint ∭ oint ∮ to → rightarrow → leftarrow ← gets ← leftrightarrow ↔ Rightarrow ⇒ Leftarrow ⇐ Leftrightarrow ⇔ " +
      "implies ⟹ iff ⟺ mapsto ↦ uparrow ↑ downarrow ↓ in ∈ notin ∉ ni ∋ subset ⊂ subseteq ⊆ supset ⊃ supseteq ⊇ cup ∪ cap ∩ setminus ∖ emptyset ∅ varnothing ∅ forall ∀ exists ∃ nexists ∄ neg ¬ lnot ¬ land ∧ wedge ∧ lor ∨ vee ∨ oplus ⊕ otimes ⊗ perp ⊥ parallel ∥ mid ∣ angle ∠ triangle △ degree ° prime ′ ldots … cdots ⋯ dots … vdots ⋮ ddots ⋱ " +
      "hbar ℏ ell ℓ Re ℜ Im ℑ aleph ℵ langle ⟨ rangle ⟩ lfloor ⌊ rfloor ⌋ lceil ⌈ rceil ⌉ vert | Vert ‖ models ⊨ vdash ⊢ top ⊤ bot ⊥ therefore ∴ because ∵ square □ checkmark ✓ dagger †").split(" ").forEach((sign, i, all) => { if (i % 2) SIGNS[all[i - 1]] = sign; });
    const WORDS = new Set("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh log ln lg exp lim max min sup inf det dim ker gcd deg arg mod".split(" "));
    const TEXT = new Set("text textrm textbf textit mathrm mathbf mathit mathsf mathtt mathcal operatorname boldsymbol bm".split(" "));
    const ACCENTS = { vec: "\u20d7", hat: "\u0302", widehat: "\u0302", bar: "\u0305", overline: "\u0305", tilde: "\u0303", dot: "\u0307", ddot: "\u0308", underline: "\u0332" };
    const pairs = (from, to) => { const out = {}; Array.from(to).forEach((c, i) => { out[Array.from(from)[i]] = c; }); return out; };
    const UP = pairs("0123456789+-=()abcdefghijklmnoprstuvwxyzABDEGHIJKLMNOPRTUVWαβγδθφχ∘′*", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂᵅᵝᵞᵟᶿᵠᵡ°′*");
    const DOWN = pairs("0123456789+-=()aehijklmnoprstuvxβγρφχ", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓᵦᵧᵨᵩᵪ");
    const DOUBLE = pairs("CHNPQRZ", "ℂℍℕℙℚℝℤ");
    const simple = (text) => !/[\s+*/=<>≤≥≠≈±∓·×÷,;:|()[\]{}^_−-]/.test(text);
    const wrap = (text) => (simple(text) ? text : "(" + text + ")");

    function convert(text) {
      let i = 0;
      function name() {
        const m = /^(?:[A-Za-z]+|[^A-Za-z])/.exec(text.slice(i, i + 40));
        i += m ? m[0].length : 0;
        return m ? m[0] : "";
      }
      /** What a command or ^ and _ take: a group in braces, a command or one sign. */
      function argument(depth) {
        while (text[i] === " ") i++;
        if (text[i] === "{") { i++; return part("}", depth + 1); }
        if (text[i] === "\\") { i++; return command(name(), depth + 1); }
        const c = String.fromCodePoint(text.codePointAt(i) || 32);
        i += c.length;
        return c;
      }
      function script(table, sign, depth) {
        const inner = argument(depth).replace(/\s+/g, "");
        const signs = Array.from(inner);
        return signs.length && signs.every((c) => table[c]) ? signs.map((c) => table[c]).join("") : sign + wrap(inner);
      }
      function command(word, depth) {
        if (depth > 30) return "\\" + word;
        if (Object.prototype.hasOwnProperty.call(SIGNS, word)) return SIGNS[word];
        if (WORDS.has(word)) return word;
        if (word === "frac" || word === "dfrac" || word === "tfrac") return wrap(argument(depth)) + "/" + wrap(argument(depth));
        if (word === "binom") return "C(" + argument(depth) + ", " + argument(depth) + ")";
        if (word === "sqrt") {
          let root = "√";
          if (text[i] === "[") {
            i++;
            const n = part("]", depth + 1);
            root = n === "3" ? "∛" : n === "4" ? "∜" : (Array.from(n).every((c) => UP[c]) ? Array.from(n).map((c) => UP[c]).join("") : n) + "√";
          }
          return root + wrap(argument(depth));
        }
        if (word === "mathbb") return Array.from(argument(depth)).map((c) => DOUBLE[c] || c).join("");
        if (TEXT.has(word)) return argument(depth);
        if (ACCENTS[word]) return Array.from(argument(depth)).map((c) => c + ACCENTS[word]).join("");
        if (word === "left" || word === "right" || /^[bB]igg?[lr]?$/.test(word)) { if (text[i] === ".") i++; return ""; }
        if (word === "\\") return "\n";
        if (word === "quad" || word === "qquad" || /^[,;:! ]$/.test(word)) return word === "!" ? "" : " ";
        return /^[{}$%&#_|]$/.test(word) ? word : "\\" + word;
      }
      function part(end, depth) {
        let out = "";
        while (i < text.length) {
          const c = text[i];
          if (c === end) { i++; break; }
          i++;
          if (depth > 30) out += c;
          else if (c === "\\") out += command(name(), depth);
          else if (c === "^") out += script(UP, "^", depth);
          else if (c === "_") out += script(DOWN, "_", depth);
          else if (c === "{") out += part("}", depth + 1);
          else out += c === "'" ? "′" : c === "~" || c === "&" ? " " : c;
        }
        return out;
      }
      return part("", 0).replace(/ {2,}/g, " ").trim();
    }
    const readable = (text) => text.replace(FORMULA, (all, block, square, round, inline) => {
      const tex = [block, square, round, inline].filter((v) => v !== undefined)[0];
      // Between single dollar signs there are more often prices than formulas.
      if (tex.length > MOST || (inline !== undefined && (!/[\\^_=]/.test(inline) || /\s$/.test(inline)))) return all;
      return convert(tex) || all;
    });
    d.beforeRow((data) => {
      const m = data.message;
      if (typeof m.content !== "string" || !/\$|\\[([]/.test(m.content)) return;
      const content = d.outsideCode(m.content, (part) => part.split(KEPT).map((p, i) => (i % 2 ? p : readable(p))).join(""));
      if (content !== m.content) data.message = Object.assign(Object.create(Object.getPrototypeOf(m)), m, { content: content });
    });
  },
});
