// contact-form.js — WS-H H4b. The ONE contact form for every entry point on
// the site (nav "Talk to us", the index band, the pricing design-partner CTA,
// the contact page, the portal sign-up). Replaces six copy-pasted #demo-modal
// blocks and two bespoke inline forms. Vanilla JS, zero dependencies; reuses
// the pages' existing classes (field, input, seg/seg-opt, btn, dialog-*) so
// it renders natively everywhere.
//
// Public API (globals, since the pages are plain HTML):
//   openForm(intent, source)                 modal; mounts on first use
//   closeForm()
//   NexinForm.mountInline(el, {intent, source})
//
// The onboarding wizard is NOT routed through here (H4b scope) — it keeps
// its own legacy payload to /api/contact.
(function () {
  "use strict";

  var INTENTS = [
    { value: "demo",           label: "Book a demo" },
    { value: "design-partner", label: "Apply as a design partner" },
    { value: "portal-access",  label: "Request portal access" },
    { value: "scope",          label: "Scope a deployment" },
    { value: "general",        label: "General enquiry" },
  ];
  var REVENUE  = ["Under $50M", "$50–200M", "$200–500M", "Over $500M"];              // contact.html bands
  var INDUSTRY = ["Retail & e-commerce", "Financial services", "Professional services",
                  "Manufacturing", "Other"];                                            // onboarding step-2 bands
  var FAIL_MSG = "Not sent — please try again. If it keeps failing, email contact-us@nexinsystems.ai";
  var HP_STYLE = "position:absolute;left:-9999px;height:0;width:0;opacity:0;";

  var seq = 0;

  // D-1471/D-1487: a submission id is "nx1_" + 32 lowercase hex — the only
  // format the server accepts. One id per form instance (see wire()).
  function newSid() {
    var c = window.crypto;
    if (c && c.randomUUID) return "nx1_" + c.randomUUID().replace(/-/g, "");
    var b = new Uint8Array(16);
    if (c && c.getRandomValues) c.getRandomValues(b); else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    return "nx1_" + Array.prototype.map.call(b, function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function options(list) {
    return '<option value="">Select…</option>' +
      list.map(function (v) { return "<option>" + esc(v) + "</option>"; }).join("");
  }

  // ── the form markup ──────────────────────────────────────────────────────
  function formHTML(id, intent, source, compact) {
    var chips = INTENTS.map(function (i) {
      // H4b.1: one option per row — each carries its own border/radius since
      // the .seg wrapper (which supplied a shared border) is gone.
      return '<label class="seg-opt" style="width:100%;box-sizing:border-box;border:1px solid var(--color-divider);border-radius:var(--radius-md);"><input type="radio" name="intent" value="' + i.value + '"' +
        (i.value === intent ? " checked" : "") + ">" + esc(i.label) + "</label>";
    }).join("");
    var grid = compact ? "1fr 1fr" : "1fr 1fr";
    return (
      '<form id="' + id + '" class="nexin-form" style="display:flex;flex-direction:column;gap:' + (compact ? 12 : 16) + 'px;" novalidate>' +
        '<input type="text" name="_hp" tabindex="-1" autocomplete="off" aria-hidden="true" style="' + HP_STYLE + '" />' +
        '<input type="hidden" name="source" value="' + esc(source) + '">' +
        '<div class="field"><label>What would you like to do?</label>' +
          '<div role="radiogroup" style="display:flex;flex-direction:column;gap:7px;">' + chips + "</div>" +
          '<span class="text-muted nexin-scope-hint" hidden style="font-size:12px;margin-top:6px;">' +
            'The guided setup takes about 20 minutes — <a href="/onboarding">start it here</a>.</span>' +
        "</div>" +
        '<div class="nexin-grid" style="display:grid;grid-template-columns:' + grid + ';gap:' + (compact ? 12 : 16) + 'px;">' +
          '<div class="field"><label>First name</label><input class="input" name="first_name" placeholder="Jane"></div>' +
          '<div class="field"><label>Last name</label><input class="input" name="last_name" placeholder="Smith"></div>' +
          '<div class="field"><label>Work email</label><input class="input" type="email" name="work_email" required placeholder="you@company.com"></div>' +
          '<div class="field"><label>Company</label><input class="input" name="company" placeholder="Acme Retail Ltd"></div>' +
          '<div class="field"><label>Your role</label><input class="input" name="role" placeholder="COO, Head of Data…"></div>' +
          '<div class="field"><label>Annual revenue</label><select class="input" name="annual_revenue">' + options(REVENUE) + "</select></div>" +
          '<div class="field" style="grid-column:1 / -1;"><label>Industry</label><select class="input" name="industry">' + options(INDUSTRY) + "</select></div>" +
        "</div>" +
        '<div class="field"><label>What are you trying to solve?</label>' +
          '<textarea class="input" name="message" placeholder="e.g. Our data is split across Shopify, Klaviyo and a spreadsheet — we want one reliable view before we invest in AI."></textarea></div>' +
        '<div class="dialog-actions" style="margin:0;">' +
          '<span class="text-muted nexin-status" style="font-size:12px;margin-right:auto;">Reply within one working day.</span>' +
          '<button type="submit" class="btn btn-primary">Send →</button>' +
        "</div>" +
      "</form>" +
      '<div class="nexin-done" hidden style="display:flex;flex-direction:column;gap:12px;">' +
        '<span style="width:40px;height:40px;border-radius:50%;border:1px solid var(--color-accent);color:var(--color-accent);display:grid;place-items:center;font-size:18px;">✓</span>' +
        '<p class="dialog-body" style="margin:0;">Sent — we\'ll reply within one working day. If it\'s urgent, email contact-us@nexinsystems.ai.</p>' +
      "</div>"
    );
  }

  // ── behaviour ────────────────────────────────────────────────────────────
  function wire(root) {
    var form = root.querySelector("form.nexin-form");
    var status = root.querySelector(".nexin-status");
    var done = root.querySelector(".nexin-done");
    var hint = root.querySelector(".nexin-scope-hint");

    function syncHint() {
      var v = (form.querySelector('input[name="intent"]:checked') || {}).value;
      hint.hidden = v !== "scope";
    }
    form.addEventListener("change", function (e) {
      if (e.target && e.target.name === "intent") syncHint();
    });
    syncHint();

    var submit = form.querySelector('button[type="submit"]');
    var sending = false;
    // D-1487: the id belongs to THIS form instance only. Retries in this form
    // reuse it; every freshly rendered form (each modal open, each inline
    // mount) gets its own, so an id never travels into a blank form.
    var sid = newSid();

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      if (sending) return;                       // D-1471: one request in flight
      var email = form.querySelector('input[name="work_email"]');
      if (!email.value || !email.checkValidity()) {
        status.textContent = "Please enter a valid work email.";
        email.focus();
        return;
      }
      var data = Object.fromEntries(new FormData(form).entries());
      var payload = {
        submission_id: sid,
        intent: data.intent || "", source: data.source || "",
        first_name: data.first_name || "", last_name: data.last_name || "",
        work_email: data.work_email || "", company: data.company || "",
        role: data.role || "", annual_revenue: data.annual_revenue || "",
        industry: data.industry || "", message: data.message || "",
        _hp: data._hp || "",
      };
      sending = true;
      submit.disabled = true;
      submit.setAttribute("aria-busy", "true");
      status.textContent = "Sending…";
      try {
        var res = await fetch("/api/contact", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        // Success only when the server confirms the CRM row (D-1471).
        if (!res.ok) throw new Error("send failed");
        form.hidden = true;
        done.hidden = false;
      } catch (err) {
        status.textContent = FAIL_MSG;
        submit.textContent = "Try again →";
      } finally {
        sending = false;
        submit.disabled = false;
        submit.removeAttribute("aria-busy");
      }
    });
  }

  // H4b.1: mobile sizing — the field grid collapses to one column on narrow
  // viewports (the inline grid style needs a media query to override, hence
  // one tiny injected stylesheet). Lives on the SHARED render path so the
  // inline mounts (contact, login) get it too — not just the modal.
  function ensureStyles() {
    if (document.getElementById("nexin-form-css")) return;
    var css = document.createElement("style");
    css.id = "nexin-form-css";
    css.textContent = "@media (max-width:480px){.nexin-form .nexin-grid{grid-template-columns:1fr !important}}";
    document.head.appendChild(css);
  }

  function render(container, opts, compact) {
    ensureStyles();
    var id = "nexin-form-" + (++seq);
    container.innerHTML = formHTML(id, (opts && opts.intent) || "demo", (opts && opts.source) || "", compact);
    wire(container);
    return container;
  }

  // ── modal ────────────────────────────────────────────────────────────────
  var modal = null;

  function ensureModal() {
    if (modal) return modal;
    modal = document.createElement("div");
    modal.className = "dialog-backdrop";
    modal.id = "nexin-modal";
    modal.hidden = true;
    modal.innerHTML =
      '<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="nexin-modal-title" style="max-width:min(640px, calc(100vw - 32px));box-sizing:border-box;">' +
        '<div style="display:flex;justify-content:space-between;align-items:baseline;">' +
          '<span class="dialog-title" id="nexin-modal-title">Talk to us</span>' +
          '<button type="button" class="btn btn-icon btn-secondary" aria-label="Close" onclick="closeForm()">×</button>' +
        "</div>" +
        '<div class="nexin-modal-body"></div>' +
      "</div>";
    modal.addEventListener("click", function (e) { if (e.target === modal) closeForm(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeForm(); });
    document.body.appendChild(modal);
    return modal;
  }

  function openForm(intent, source) {
    var m = ensureModal();
    // fresh form per open so a prior success/error state never leaks
    render(m.querySelector(".nexin-modal-body"), { intent: intent || "demo", source: source || "" }, true);
    m.hidden = false;
    var first = m.querySelector('input[name="first_name"]');
    if (first) first.focus();
  }

  function closeForm() {
    if (modal) modal.hidden = true;
  }

  function mountInline(el, opts) {
    return render(el, opts || {}, false);
  }

  window.openForm = openForm;
  window.closeForm = closeForm;
  window.NexinForm = { openForm: openForm, closeForm: closeForm, mountInline: mountInline, INTENTS: INTENTS };
})();
