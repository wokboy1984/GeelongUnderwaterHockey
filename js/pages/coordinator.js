// ---------------------------------------------------------------------------
// Game Coordination workspace (live site, real backend) — for members with
// the game_coordinator or administrator role. Four tabs, wired to real data:
// Attendance, Teams, Timetable, Publish.
// ---------------------------------------------------------------------------
window.GUWH = window.GUWH || {};
GUWH.Pages = GUWH.Pages || {};

(function () {
  const { Container, Button, Pill, Icon, SectionHeading, FormField, inputCls } = GUWH.UI;
  const { navigate } = GUWH.Router;

  // Attendance (the weekly roll + its closed-out History) moved out to its
  // own top-level "Attendance" item under Admin Functions (13 Sept 2026,
  // Cheongy's request) — it's no longer one of these tabs. Game Coordination
  // is now Teams/Timetable/Publish only.
  const TABS = [
    { key: "teams", label: "Teams", path: "/coordinator/teams" },
    { key: "schedule", label: "Timetable", path: "/coordinator/schedule" },
    { key: "scores", label: "Scores", path: "/coordinator/scores" },
    { key: "publish", label: "Publish", path: "/coordinator/publish" },
  ];

  // Matches isLikelyEmail in netlify/functions/_shared/roles.mts. Loose on
  // purpose: the job is catching a typo or a name typed into the wrong box.
  // The confirm field is the real defence against a wrong-but-valid address.
  function isLikelyEmail(value) {
    return /^[^\s@]+@[^\s@.]+\.[^\s@]+$/.test(value);
  }

  function CoordinatorTabs({ active }) {
    return h(
      "div",
      { className: "flex flex-wrap gap-2 mb-8 border-b border-black/10" },
      TABS.map((t) =>
        h(
          "button",
          {
            key: t.key,
            onClick: () => navigate(t.path),
            className: cx(
              "px-4 py-3 text-sm font-semibold border-b-2 -mb-px transition",
              active === t.key ? "border-[var(--accent)] text-[var(--accent-dark)]" : "border-transparent text-[var(--ink-soft)] hover:text-[var(--ink)]"
            ),
          },
          t.label
        )
      )
    );
  }

  // ---------------------------------------------------------------- Attendance
  // Upcoming Wednesday in the club's terms (today if it's Wednesday) -
  // used for page headings only; the server decides which week data
  // belongs to.
  // Tells the Tonight strip to refresh after anything on Game Coordination
  // changes (teams loaded or moved, timetable saved, scores, publish).
  function coordChanged() { try { window.dispatchEvent(new Event("guwh:coord-changed")); } catch (e) {} }

  function upcomingWednesdayLocal() {
    const d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + ((3 - d.getDay() + 7) % 7));
    return d;
  }
  function addDaysISO(iso, n) {
    const d = new Date(iso + "T12:00:00");
    d.setDate(d.getDate() + n);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  // Roll by game night (12 Oct 2026, Cheongy): the roll used to record
  // against *today*. Now the page works on a chosen Wednesday - Thu/Fri it
  // opens on the night just gone, otherwise the upcoming one - and Prev /
  // Next moves between weeks (last 12 weeks + upcoming).
  // Replies at a glance (20 Oct 2026). Members can now decline explicitly,
  // so "not confirmed" splits into two very different groups: people who
  // said no, and people who haven't replied. Only the second group is
  // worth chasing. Names are listed for declines because the coordinator
  // often wants to know who specifically is out; no-replies are a count,
  // since that list is just "everyone else".
  function ReplySummary({ declined, noReply }) {
    const hasDeclines = declined && declined.length > 0;
    if (!hasDeclines && noReply == null) return null;
    return h(
      "div",
      { className: "flex flex-wrap items-center gap-x-4 gap-y-1 mb-2 text-xs text-[var(--ink-soft)]" },
      hasDeclines &&
        h(
          "span",
          null,
          h("span", { className: "font-semibold text-[var(--ink)]" }, "Can't make it (" + declined.length + "): "),
          declined.map((d) => d.displayName).join(", ")
        ),
      noReply != null &&
        h(
          "span",
          null,
          h("span", { className: "font-semibold text-[var(--ink)]" }, noReply),
          " not replied"
        )
    );
  }

  function AttendanceTab() {
    const [week, setWeek] = React.useState(null); // null = server default
    const [sessionDate, setSessionDate] = React.useState(null);
    const [players, setPlayers] = React.useState([]);
    const [declined, setDeclined] = React.useState([]);
    const [noReply, setNoReply] = React.useState(null);
    const [checkin, setCheckin] = React.useState(null); // { sessionDate, players, closed, closedAt, closedByName }
    const [newPlayers, setNewPlayers] = React.useState([]);
    const [trialSignups, setTrialSignups] = React.useState([]);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState(null);
    const [addQuery, setAddQuery] = React.useState("");
    const [addResults, setAddResults] = React.useState([]);
    // Add a player (21 Oct 2026): name and email, typed twice. A typo here
    // creates an account nobody can reach and emails a stranger.
    // A whole family (5 Nov 2026): children are added under them, no email.
    const emptyAdd = () => ({ firstName: "", lastName: "", email: "", confirmEmail: "", kind: "player", gender: "", children: [] });
    const [addPlayer, setAddPlayer] = React.useState(emptyAdd);
    const [addingTrial, setAddingTrial] = React.useState(null); // trial signup id being added
    const [addNotice, setAddNotice] = React.useState(null);
    const [roll, setRoll] = React.useState({}); // memberId -> ticked, pending edits not yet saved
    const [savingRoll, setSavingRoll] = React.useState(false);
    const [closingRoll, setClosingRoll] = React.useState(false);
    const searchSeq = React.useRef(0);
    const searchTimer = React.useRef(null);

    function load(date) {
      setLoading(true);
      setError(null);
      const q = date ? "date=" + encodeURIComponent(date) : "";
      return Promise.all([
        GUWH.Identity.authFetch("/api/coordinator/attendance" + (q ? "?" + q : "")).then((r) => r.json()),
        GUWH.Identity.authFetch("/api/coordinator/checkin" + (q ? "?" + q : "")).then((r) => r.json()),
        GUWH.Identity.authFetch("/api/invites?scope=all").then((r) => r.json()).catch(() => ({ ok: false })),
        GUWH.Identity.authFetch("/api/trial-signup?scope=coordinator" + (q ? "&" + q : "")).then((r) => r.json()).catch(() => ({ ok: false })),
      ])
        .then(([a, c, i, t]) => {
          if (a.ok) { setSessionDate(a.sessionDate); setPlayers(a.players); setDeclined(a.declined || []); setNoReply(a.noReply == null ? null : a.noReply); }
          else setError(a.error || "Something went wrong");
          // This used to be silently dropped on failure (no `else`), so a
          // real DB/permission error here left the roll simply missing with
          // no explanation — looked like "attendance is broken" rather than
          // showing what actually went wrong. Surface it now.
          if (c.ok) setCheckin(c);
          else setError(c.error || "Could not load today's roll.");
          if (i.ok) setNewPlayers(i.invites);
          if (t && t.ok) setTrialSignups(t.signups || []);
        })
        .catch((e) => setError(String(e)))
        .finally(() => setLoading(false));
    }

    // A link from the Dashboard's trial alert opens on that week (11 Nov 2026).
    React.useEffect(() => {
      const d = GUWH.Router.queryParam && GUWH.Router.queryParam("date");
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) { setWeek(d); load(d); } else load();
    }, []);
    function goToWeek(date) { setWeek(date); setAddQuery(""); setAddResults([]); load(date); }
    // "Didn't come" on a free-trial booking (11 Nov 2026): off the alerts.
    function setTrialDismissed(t, dismissed) {
      GUWH.Identity.authFetch("/api/trial-signup", { method: "POST", body: JSON.stringify({ action: dismissed ? "dismiss" : "undismiss", id: t.id }) })
        .then((r) => r.json())
        .then((d) => {
          if (!d.ok) return;
          setTrialSignups((list) => list.map((x) => (x.id === t.id ? Object.assign({}, x, { dismissed }) : x)));
          coordChanged();
        })
        .catch(() => {});
    }

    // The roll's tick state starts from whatever's already saved for today,
    // every time a fresh `checkin` comes in (first load, and after Save/Close/Reopen).
    // Anyone confirmed who hasn't been marked yet starts ticked (3 Nov 2026,
    // Liam: "I'm coming" counts as attended unless the coordinator unticks
    // a no-show). It's still only saved, and charged, on Save/Close Roll.
    React.useEffect(() => {
      if (!checkin) return;
      const next = {};
      checkin.players.forEach((p) => { if (p.marked) next[p.id] = p.attended; });
      setRoll(next);
    }, [checkin]);
    const ticked = (id) => (id in roll ? !!roll[id] : true);

    // The roll is per Wednesday (12 Oct 2026): the week switcher picks the
    // game night. A future night is view-only until the day; past nights
    // can still be corrected (see coordinator-checkin.mts).
    const isFuture = !!(checkin && checkin.today && checkin.sessionDate > checkin.today);
    const isPast = !!(checkin && checkin.today && checkin.sessionDate < checkin.today);
    // Automatic attendance (5 Nov 2026): from 11 Nov the night records
    // itself at 8pm from who's booked in, so there's nothing to tick until
    // then. Once it has, the night can be reopened and edited by hand.
    const auto = checkin && checkin.autoClose;
    const autoPending = !!(auto && !auto.ran);
    const editable = !!(checkin && !checkin.closed && !isFuture && !autoPending);
    const weeks = checkin && checkin.upcoming
      ? Array.from({ length: 13 }, (_, i) => addDaysISO(checkin.upcoming, -7 * i))
      : [];

    async function setAttendance(memberEmail, isIn) {
      setError(null);
      try {
        const res = await GUWH.Identity.authFetch("/api/coordinator/attendance", { method: "POST", body: JSON.stringify({ sessionDate, memberEmail, in: isIn }) });
        const data = await res.json();
        if (data.ok) { setSessionDate(data.sessionDate); setPlayers(data.players); setAddQuery(""); setAddResults([]); }
        else setError(data.error || "Something went wrong");
      } catch (e) {
        setError(String(e));
      }
    }

    async function addGuestPlayer(ev) {
      ev.preventDefault();
      const f = addPlayer.firstName.trim();
      const l = addPlayer.lastName.trim();
      const e1 = addPlayer.email.trim().toLowerCase();
      const e2 = addPlayer.confirmEmail.trim().toLowerCase();
      setError(null);
      setAddNotice(null);
      if (!f || !l) { setError("Enter both a first and last name."); return; }
      if (!isLikelyEmail(e1)) { setError("That email address doesn't look right."); return; }
      if (e1 !== e2) { setError("The two email addresses don't match. Check for a typo — this one gets an invitation."); return; }
      const children = addPlayer.children.filter((c) => c.firstName.trim());
      if (addPlayer.kind === "none" && !children.length) { setError("Add the children they're bringing, or choose what they're here for."); return; }
      const ok = await postNewPlayer({ firstName: f, lastName: l, email: e1, kind: addPlayer.kind, gender: addPlayer.gender || null, children });
      if (ok) setAddPlayer(emptyAdd());
    }

    // Shared by the form above and "Add to tonight" on a free-trial signup.
    async function postNewPlayer(fields) {
      setError(null);
      setAddNotice(null);
      try {
        const res = await GUWH.Identity.authFetch("/api/coordinator/attendance", {
          method: "POST",
          body: JSON.stringify(Object.assign({ sessionDate }, fields)),
        });
        const data = await res.json();
        if (!data.ok) { setError(data.error || "Something went wrong"); return false; }
        setSessionDate(data.sessionDate);
        setPlayers(data.players);
        const f = fields.firstName;
        const kids = data.childrenAdded ? " and " + data.childrenAdded + " child" + (data.childrenAdded === 1 ? "" : "ren") : "";
        setAddNotice(
          data.recognised
            ? f + " is already a member — booked " + (kids ? "them" + kids : "them") + " in for this week."
            : data.invited
            ? f + kids + " added, and an invitation is on its way to " + fields.email + "."
            : f + kids + " added to the roll, but the invitation couldn't be sent" + (data.inviteProblem ? ": " + data.inviteProblem : ".")
        );
        return true;
      } catch (e) {
        setError(String(e));
        return false;
      }
    }

    // Free-trial signup -> real members, booked in, in one tap.
    // The week on screen is in the past (11 Nov 2026): "Add to tonight"
    // would book them into that week, so it says which week, and ticks them
    // on that night's roll - you only add someone afterwards if they came.
    const pastWeek = !!(checkin && checkin.upcoming && sessionDate && sessionDate < checkin.upcoming);
    const weekLabel = sessionDate ? new Date(sessionDate + "T12:00:00").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" }) : "";
    async function addTrialToTonight(t) {
      setAddingTrial(t.id);
      const ok = await postNewPlayer({
        firstName: t.firstName,
        lastName: t.lastName,
        email: t.email,
        kind: t.parentPlaying ? "player" : "none",
        children: (t.children || []).map((c) => ({ firstName: c.firstName })),
        trialSignupId: t.id,
        markAttended: pastWeek,
      });
      setAddingTrial(null);
      if (ok && pastWeek) load(sessionDate); // shows them ticked on that roll
      if (ok) {
        setTrialSignups((list) => list.map((x) => (x.id === t.id ? Object.assign({}, x, { added: true }) : x)));
        coordChanged(); // clears it from the menu badge and Dashboard card
      }
    }
    function setChild(i, key, value) {
      setAddPlayer((v) => Object.assign({}, v, { children: v.children.map((c, j) => (j === i ? Object.assign({}, c, { [key]: value }) : c)) }));
    }

    function onSearchChange(value) {
      setAddQuery(value);
      const seq = ++searchSeq.current;
      const query = value.trim();
      if (query.length < 2) { setAddResults([]); return; }
      window.clearTimeout(searchTimer.current);
      searchTimer.current = window.setTimeout(() => {
        GUWH.Identity.authFetch("/api/coordinator/attendance?q=" + encodeURIComponent(query))
          .then((r) => r.json())
          .then((data) => { if (seq === searchSeq.current && data.ok) setAddResults(data.matches); })
          .catch(() => {});
      }, 250);
    }

    function tick(memberId, checked) {
      setRoll((prev) => Object.assign({}, prev, { [memberId]: checked }));
    }

    // One request, tick states for every confirmed player at once — this
    // replaced ticking each box firing its own instant save (13 Sept 2026,
    // Cheongy's request for a plain "tick, then Save/Close" roll instead).
    // `close` also closes the day out in the same request, so "Close Roll"
    // doesn't need a separate Save first.
    async function submitRoll(close) {
      if (!checkin) return;
      close ? setClosingRoll(true) : setSavingRoll(true);
      setError(null);
      try {
        const entries = players.map((p) => ({ memberId: p.id, attended: ticked(p.id) }));
        const res = await GUWH.Identity.authFetch("/api/coordinator/checkin", {
          method: "POST",
          body: JSON.stringify({ sessionDate: checkin.sessionDate, action: "save", entries, close: !!close }),
        });
        const data = await res.json();
        if (data.ok) setCheckin(data);
        else setError(data.error || "Something went wrong");
      } catch (e) {
        setError(String(e));
      } finally {
        close ? setClosingRoll(false) : setSavingRoll(false);
      }
    }

    async function reopenRoll() {
      if (!checkin) return;
      setError(null);
      try {
        const res = await GUWH.Identity.authFetch("/api/coordinator/checkin", {
          method: "POST",
          body: JSON.stringify({ sessionDate: checkin.sessionDate, action: "reopen" }),
        });
        const data = await res.json();
        if (data.ok) setCheckin(data);
        else setError(data.error || "Something went wrong");
      } catch (e) {
        setError(String(e));
      }
    }

    return h(
      React.Fragment,
      null,
      error && h("p", { className: "text-sm text-[var(--bad)] mb-4" }, error),
      checkin && h("div", { className: "max-w-md" }, h(GUWH.UI.WeekSwitcher, { date: checkin.sessionDate, weeks, upcoming: checkin.upcoming, onChange: goToWeek })),

      // ---- Add an existing member: type-ahead by name, not raw email ----
      h(
        "div",
        { className: "mt-6 rounded-2xl bg-white ring-1 ring-black/5 p-5 relative" },
        h(FormField, { label: "Add existing member" }, h("input", { className: inputCls, value: addQuery, onChange: (e) => onSearchChange(e.target.value), placeholder: "Start typing a name…" })),
        addResults.length > 0 &&
          h(
            "div",
            { className: "absolute left-5 right-5 mt-1 rounded-xl bg-white ring-1 ring-black/10 shadow-lg z-10 overflow-hidden" },
            addResults.map((m) =>
              h(
                "button",
                {
                  key: m.id,
                  type: "button",
                  onClick: () => setAttendance(m.email, true),
                  className: "w-full text-left px-4 py-2.5 text-sm hover:bg-[var(--sand)] flex items-center justify-between",
                },
                h("span", null, GUWH.displayName(m)),
                h("span", { className: "text-xs text-[var(--ink-soft)]" }, m.email)
              )
            )
          )
      ),
      h(
        "form",
        { onSubmit: addGuestPlayer, className: "mt-3 rounded-2xl bg-white ring-1 ring-black/5 p-5 flex flex-col gap-3" },
        h("p", { className: "text-sm font-semibold text-[var(--ink)]" }, "Add a player or family"),
        h("p", { className: "text-xs text-[var(--ink-soft)] -mt-2" }, "Books them in for this week and emails them an invitation to set up their account. The email is typed twice because a mistake here invites a stranger. Bringing children? Add them below: they go on this person's account, no email needed."),
        h(
          "div",
          { className: "grid sm:grid-cols-2 gap-3" },
          h(FormField, { label: "First name" }, h("input", { className: inputCls, value: addPlayer.firstName, onChange: (e) => setAddPlayer((v) => Object.assign({}, v, { firstName: e.target.value })) })),
          h(FormField, { label: "Last name" }, h("input", { className: inputCls, value: addPlayer.lastName, onChange: (e) => setAddPlayer((v) => Object.assign({}, v, { lastName: e.target.value })) })),
          h(FormField, { label: "Email" }, h("input", { type: "email", autoComplete: "off", className: inputCls, value: addPlayer.email, onChange: (e) => setAddPlayer((v) => Object.assign({}, v, { email: e.target.value })) })),
          h(FormField, { label: "Confirm email" }, h("input", { type: "email", autoComplete: "off", className: inputCls, value: addPlayer.confirmEmail, onChange: (e) => setAddPlayer((v) => Object.assign({}, v, { confirmEmail: e.target.value })) })),
          h(
            FormField,
            { label: "Here for" },
            h(
              "select",
              { className: inputCls, value: addPlayer.kind, onChange: (e) => setAddPlayer((v) => Object.assign({}, v, { kind: e.target.value })) },
              h("option", { value: "player" }, "Playing"),
              h("option", { value: "swim" }, "Lane swim"),
              h("option", { value: "volunteer" }, "Volunteering"),
              addPlayer.children.length > 0 && h("option", { value: "none" }, "Just bringing the kids")
            )
          ),
          h(
            FormField,
            { label: "Gender", hint: "Optional, for the MVP awards" },
            h(
              "select",
              { className: inputCls, value: addPlayer.gender, onChange: (e) => setAddPlayer((v) => Object.assign({}, v, { gender: e.target.value })) },
              h("option", { value: "" }, "Not specified"),
              h("option", { value: "male" }, "Male"),
              h("option", { value: "female" }, "Female")
            )
          )
        ),
        // Children (5 Nov 2026): one row each.
        addPlayer.children.map((c, i) =>
          h(
            "div",
            { key: i, className: "rounded-xl bg-[var(--sand)] p-3 grid sm:grid-cols-[1fr_1fr_1fr_auto_auto] gap-3 items-end" },
            h(FormField, { label: "Child's first name" }, h("input", { className: inputCls, value: c.firstName, onChange: (e) => setChild(i, "firstName", e.target.value) })),
            h(FormField, { label: "Last name", hint: "If not " + (addPlayer.lastName || "the parent's") }, h("input", { className: inputCls, value: c.lastName, placeholder: addPlayer.lastName, onChange: (e) => setChild(i, "lastName", e.target.value) })),
            h(FormField, { label: "Date of birth", hint: "If known" }, h("input", { type: "date", className: inputCls, value: c.dateOfBirth, onChange: (e) => setChild(i, "dateOfBirth", e.target.value) })),
            h(
              FormField,
              { label: "Gender" },
              h(
                "select",
                { className: inputCls + " !w-auto", value: c.gender || "", onChange: (e) => setChild(i, "gender", e.target.value) },
                h("option", { value: "" }, "Not specified"),
                h("option", { value: "male" }, "Male"),
                h("option", { value: "female" }, "Female")
              )
            ),
            h(
              "div",
              { className: "flex items-center gap-2" },
              h(
                "select",
                { className: inputCls + " !w-auto", "aria-label": "Here for", value: c.kind, onChange: (e) => setChild(i, "kind", e.target.value) },
                h("option", { value: "player" }, "Playing"),
                h("option", { value: "swim" }, "Lane swim"),
                h("option", { value: "volunteer" }, "Volunteering")
              ),
              h("button", { type: "button", className: "text-xs text-[var(--ink-soft)] underline", onClick: () => setAddPlayer((v) => Object.assign({}, v, { children: v.children.filter((_, j) => j !== i), kind: v.kind === "none" && v.children.length === 1 ? "player" : v.kind })) }, "Remove")
            )
          )
        ),
        h(
          "div",
          null,
          h("button", { type: "button", className: "text-sm font-semibold text-[var(--accent-dark)] underline", onClick: () => setAddPlayer((v) => Object.assign({}, v, { children: v.children.concat({ firstName: "", lastName: "", dateOfBirth: "", kind: "player", gender: "" }) })) }, "+ Add a child")
        ),
        addNotice && h("p", { className: "text-sm text-[var(--good-dark)]", role: "status" }, addNotice),
        h("div", null, h(Button, { type: "submit", variant: "ghost" }, h(Icon, { name: "plus", size: 16 }), addPlayer.children.length ? "Add family" : "Add Player"))
      ),

      // ---- Confirmed list — tick who showed up, then Save Roll / Close Roll ----
      h(
        "div",
        { className: "mt-8" },
        h("h3", { className: "font-display text-lg font-bold text-[var(--ink)] mb-1" }, "Confirmed (" + players.length + ")"),
        // Who said no, and how many never answered (20 Oct 2026). Without
        // this the coordinator can't tell a quiet week from an unanswered
        // one, and chases people who've already replied.
        h(ReplySummary, { declined, noReply }),
        checkin
          ? h(
              React.Fragment,
              null,
              autoPending
                ? h("p", { className: "text-xs text-[var(--ink-soft)] mb-1" }, "Nothing to tick: attendance records itself at 8pm on the night. Everyone listed here is counted as coming for what they booked, and charged for it. Someone didn't turn up? Press Cancel next to their name before 8pm.")
                : auto && !checkin.closed
                ? h("p", { className: "text-xs text-[var(--ink-soft)] mb-1" }, "Reopened. Tick or untick anyone, then Save Roll, and Close Roll when you're done. Saving changes that night's game fees.")
                : !auto && h("p", { className: "text-xs text-[var(--ink-soft)] mb-1" }, "Everyone who said they're coming starts ticked. Untick anyone who didn't turn up, then Save Roll. Nothing is charged until the roll is saved — see Finance."),
              editable && players.some((p) => !(checkin.players.find((c) => c.id === p.id) || {}).marked) &&
                h("p", { className: "text-xs font-semibold text-[#8a5a12] mb-1" }, "Not saved yet."),
              isFuture && !auto && h("p", { className: "text-xs font-semibold text-[#8a5a12] mb-3" }, "This game hasn't happened yet — the roll opens on the night. You can still add or cancel players."),
              isPast && h("p", { className: "text-xs font-semibold text-[var(--accent-dark)] mb-3" }, "Past week — saving updates that night's roll and game fees."),
              !isFuture && !isPast && h("div", { className: "mb-3" }),
              checkin.closed &&
                h(
                  "div",
                  { className: "flex items-center gap-2 mb-3" },
                  h(Pill, { tone: "good" }, h(Icon, { name: "check", size: 12 }), checkin.closedAuto ? "Closed automatically at 8pm" : "Closed out by " + checkin.closedByName),
                  h(Button, { size: "sm", variant: "ghost", onClick: reopenRoll }, "Reopen")
                )
            )
          : loading
          ? h("p", { className: "text-xs text-[var(--ink-soft)] mb-3" }, "Loading the roll…")
          : h(
              "p",
              { className: "text-xs font-semibold text-[var(--bad)] mb-3 flex items-center gap-2 flex-wrap" },
              "Couldn't load the roll.",
              h("button", { type: "button", className: "underline", onClick: () => load(week) }, "Retry")
            ),
        loading
          ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Loading…")
          : players.length === 0
          ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Nobody's confirmed yet.")
          : h(
              "div",
              { className: "rounded-2xl bg-[var(--sand)] divide-y divide-black/5" },
              players.map((p) =>
                h(
                  "div",
                  { key: p.id, className: "flex items-center justify-between px-5 py-3 gap-3" },
                  h(
                    "div",
                    null,
                    h(
                      "p",
                      { className: "text-sm font-semibold text-[var(--ink)] flex items-center gap-2" },
                      GUWH.displayName(p),
                      p.isNew && h(Pill, { tone: "accent" }, "New"),
                      // What they're here for (20 Oct 2026). Only shown when it isn't
                      // playing, since that's nearly everyone and a pill on every row
                      // would be noise. It matters here because swimmers and volunteers
                      // are charged differently and are kept out of teams.
                      p.kind === "swim" && h(Pill, { tone: "dark" }, "Lane swim"),
                      p.kind === "volunteer" && h(Pill, { tone: "dark" }, "Volunteer")
                    ),
                    // No email under ordinary members (21 Oct 2026, site review
                    // AT-1): the roll is often open poolside where others can see it.
                    (p.parentName || (p.email && p.email.endsWith("@no-login.guwh"))) &&
                      h("p", { className: "text-xs text-[var(--ink-soft)]" }, p.parentName ? "Child of " + p.parentName : "Walk-in — no account")
                  ),
                  h(
                    "div",
                    { className: "flex items-center gap-3" },
                    checkin && !autoPending &&
                      h(
                        "label",
                        { className: "flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)]" },
                        h("input", {
                          type: "checkbox",
                          checked: ticked(p.id),
                          disabled: checkin.closed || isFuture,
                          onChange: (e) => tick(p.id, e.target.checked),
                        }),
                        "Attended"
                      ),
                    h(Button, { size: "sm", variant: "ghost", onClick: () => setAttendance(p.email, false) }, "Cancel")
                  )
                )
              )
            ),
        editable &&
          h(
            "div",
            { className: "mt-4 flex flex-wrap gap-3" },
            h(Button, { variant: "secondary", disabled: savingRoll || closingRoll, onClick: () => submitRoll(false) }, savingRoll ? "Saving…" : "Save Roll"),
            h(Button, { variant: "dark", disabled: savingRoll || closingRoll, onClick: () => submitRoll(true) }, closingRoll ? "Closing…" : "Close Roll")
          )
      ),

      // ---- New Players Today: Free Trial + Bring a Mate only — walk-ins
      // added above are just visitors and aren't counted here. Free Trial
      // has no real signup data behind it yet (see /new-player), so this
      // only ever lists registered Bring a Mate guests for now — the
      // section is built so a Free Trial source can be added later.
      h(
        "div",
        { className: "mt-8" },
        h("h3", { className: "font-display text-lg font-bold text-[var(--ink)] mb-3" }, "New players this week"),
        // Free Trial signups for the upcoming Wednesday (2 Oct 2026 — the
        // /new-player form now saves for real via /api/trial-signup).
        // Gear size, writing hand and emergency contact shown so whoever
        // meets them poolside has it to hand.
        trialSignups.length > 0 &&
          h(
            "div",
            { className: "rounded-2xl bg-[var(--warn-10)] divide-y divide-black/10 mb-3" },
            trialSignups.map((t) =>
              h(
                "div",
                { key: "t" + t.id, className: "flex items-start justify-between gap-3 px-5 py-3" },
                h(
                  "div",
                  { className: "min-w-0" },
                  h("p", { className: "text-sm font-semibold text-[var(--ink)]" }, t.name + (t.age ? " (" + t.age + ")" : "")),
                  t.invitedBy && h("p", { className: "text-xs font-semibold text-[var(--accent-dark)]" }, t.invitedBy + "'s mate"),
                  t.earlier && h("p", { className: "text-xs font-semibold text-[var(--bad)]" },
                    "Booked for " + new Date(t.bookedFor + "T12:00:00").toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" }) + ", never added. Coming tonight instead? Add them here."),
                  h("p", { className: "text-xs text-[var(--ink-soft)]" }, "Fins/shoe " + (t.finSize || "?") + " · " + (t.handed || "Right") + "-handed" + (t.heardFrom ? " · heard via " + t.heardFrom : "")),
                  h("p", { className: "text-xs text-[var(--ink-soft)]" }, (t.phone ? t.phone + " · " : "") + t.email),
                  h("p", { className: "text-xs text-[var(--ink-soft)]" }, "Emergency: " + t.emergencyName + " " + t.emergencyPhone),
                  (t.children || []).length > 0 &&
                    h("p", { className: "text-xs font-semibold text-[var(--ink)] mt-1" },
                      (t.parentPlaying ? "Bringing " : "Not playing, bringing ") +
                      t.children.map((c) => c.firstName + " (" + c.age + (c.finSize ? ", fins " + c.finSize : "") + ")").join(", "))
                ),
                h(
                  "div",
                  { className: "flex flex-col items-end gap-2 shrink-0" },
                  h(Pill, { tone: "accent" }, "Free trial"),
                  t.added
                    ? h("span", { className: "text-xs font-semibold text-[var(--good-dark)] flex items-center gap-1" }, h(Icon, { name: "check", size: 12 }), "Added")
                    : h(Button, { size: "sm", disabled: addingTrial === t.id, onClick: () => addTrialToTonight(t) },
                        addingTrial === t.id ? "Adding…" : ((t.children || []).length ? "Add family to " : "Add to ") + (pastWeek ? weekLabel : "tonight")),
                  !t.added && pastWeek && h("span", { className: "text-[11px] text-[var(--ink-soft)] text-right max-w-[11rem]" }, "Books them into " + weekLabel + " and ticks them on that roll"),
                  !t.added && (t.dismissed
                    ? h("button", { type: "button", onClick: () => setTrialDismissed(t, false), className: "text-xs font-semibold text-[var(--ink-soft)] hover:underline" }, "Marked didn't come · Undo")
                    : h("button", { type: "button", onClick: () => setTrialDismissed(t, true), className: "text-xs font-semibold text-[var(--ink-soft)] hover:underline" }, "Didn't come"))
                )
              )
            )
          ),
        newPlayers.length === 0 && trialSignups.length === 0
          ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "No new Bring a Mate or Free Trial players registered recently.")
          : h(
              "div",
              { className: "rounded-2xl bg-[var(--accent-12)] divide-y divide-black/10" },
              newPlayers.map((inv) =>
                h(
                  "div",
                  { key: inv.id, className: "flex items-center justify-between px-5 py-3" },
                  h(
                    "div",
                    null,
                    h("p", { className: "text-sm font-semibold text-[var(--ink)]" }, inv.guestName),
                    h("p", { className: "text-xs text-[var(--ink-soft)]" }, "Invited by " + inv.inviterName)
                  ),
                  h(Pill, { tone: "good" }, "Registered")
                )
              )
            )
      )
    );
  }

  // ---------------------------------------------------------------- History (Administrator only)
  function HistoryTab() {
    const [days, setDays] = React.useState(null);
    const [selected, setSelected] = React.useState(null);
    const [detail, setDetail] = React.useState(null);
    const [error, setError] = React.useState(null);

    React.useEffect(() => {
      GUWH.Identity.authFetch("/api/coordinator/attendance-history")
        .then((r) => r.json())
        .then((data) => (data.ok ? setDays(data.days) : setError(data.error || "Something went wrong")))
        .catch((e) => setError(String(e)));
    }, []);

    function open(date) {
      setSelected(date);
      setDetail(null);
      GUWH.Identity.authFetch("/api/coordinator/attendance-history?date=" + encodeURIComponent(date))
        .then((r) => r.json())
        .then((data) => (data.ok ? setDetail(data) : setError(data.error || "Something went wrong")))
        .catch((e) => setError(String(e)));
    }

    return h(
      React.Fragment,
      null,
      error && h("p", { className: "text-sm text-[var(--bad)] mb-4" }, error),
      !selected &&
        h(
          "div",
          null,
          h("h3", { className: "font-display text-lg font-bold text-[var(--ink)] mb-3" }, "Closed-out days"),
          !days
            ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Loading…")
            : days.length === 0
            ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "No days have been closed out yet.")
            : h(
                "div",
                { className: "rounded-2xl bg-[var(--sand)] divide-y divide-black/5" },
                days.map((d) =>
                  h(
                    "button",
                    { key: d.sessionDate, onClick: () => open(d.sessionDate), className: "w-full text-left flex items-center justify-between px-5 py-3 hover:bg-black/5" },
                    h(
                      "div",
                      null,
                      h("p", { className: "text-sm font-semibold text-[var(--ink)]" }, GUWH.formatDate(new Date(d.sessionDate + "T00:00:00"))),
                      h("p", { className: "text-xs text-[var(--ink-soft)]" }, "Closed by " + d.closedByName)
                    ),
                    h(Pill, { tone: "dark" }, d.attendedCount + " attended")
                  )
                )
              )
        ),
      selected &&
        h(
          "div",
          null,
          h(Button, { size: "sm", variant: "ghost", className: "mb-4", onClick: () => { setSelected(null); setDetail(null); } }, "← Back to history"),
          h("h3", { className: "font-display text-lg font-bold text-[var(--ink)] mb-1" }, GUWH.formatDate(new Date(selected + "T00:00:00"))),
          !detail
            ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Loading…")
            : h(
                React.Fragment,
                null,
                h("p", { className: "text-xs text-[var(--ink-soft)] mb-4" }, "Closed by " + detail.closedByName + " · " + new Date(detail.closedAt).toLocaleString("en-AU")),
                detail.players.length === 0
                  ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Nobody was marked attended that day.")
                  : h(
                      "div",
                      { className: "rounded-2xl bg-[var(--sand)] divide-y divide-black/5" },
                      detail.players.map((p, i) =>
                        h(
                          "div",
                          { key: i, className: "px-5 py-3" },
                          h("p", { className: "text-sm font-semibold text-[var(--ink)]" }, GUWH.displayName(p)),
                          h("p", { className: "text-xs text-[var(--ink-soft)]" }, "Emergency contact: " + (p.emergencyName ? p.emergencyName + (p.emergencyPhone ? " · " + p.emergencyPhone : "") : "Not on file"))
                        )
                      )
                    )
              )
        )
    );
  }

  // ---------------------------------------------------------------- Teams
  function PlayerRow({ player, action, fromLastWeek, onDragStart, onDragEnd }) {
    return h(
      "div",
      {
        // One line per person where there's room (11 Nov 2026, Liam: in the
        // half-width team cards the dropdowns squeezed the name into a
        // column one word wide). The name and tags never break mid-phrase;
        // when the card is too narrow, the dropdowns move under the name.
        className: cx("flex flex-wrap items-center bg-white rounded-xl px-3 py-2 gap-x-3 gap-y-2", onDragStart && "cursor-grab active:cursor-grabbing"),
        draggable: !!onDragStart,
        onDragStart: onDragStart ? (e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", player.email); onDragStart(player); } : undefined,
        onDragEnd: onDragEnd || undefined,
      },
      onDragStart && h(Icon, { name: "grip", size: 14, className: "text-[var(--ink-soft)] shrink-0 hidden sm:block" }),
      h(
        "div",
        { className: "flex-1 basis-56 min-w-0 flex items-center gap-x-2 gap-y-1 flex-wrap" },
        h("span", { className: "text-sm font-medium text-[var(--ink)] whitespace-nowrap" }, GUWH.displayName(player)),
        player.isNew && h(Pill, { tone: "accent", className: "!py-0.5 !px-2 !text-[10px] whitespace-nowrap" }, "New"),
        player.grade && h(Pill, { tone: "dark", className: "!py-0.5 !px-2 !text-[10px] whitespace-nowrap" }, "Grade " + player.grade),
        player.position && h("span", { className: "text-xs text-[var(--ink-soft)] whitespace-nowrap" }, player.position),
        fromLastWeek && h("span", { className: "text-[10px] font-semibold text-[var(--accent-dark)] whitespace-nowrap" }, "Same team as last week")
      ),
      // Full width under the name on a phone, so the dropdowns sit side by side.
      action && h("div", { className: "w-full sm:w-auto sm:ml-auto" }, action)
    );
  }

  function TeamsTab() {
    const [board, setBoard] = React.useState(null);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState(null);
    const [assignTo, setAssignTo] = React.useState({}); // memberId -> teamId
    const [newTeamName, setNewTeamName] = React.useState("");
    const [newTeamDev, setNewTeamDev] = React.useState(false);
    const [renaming, setRenaming] = React.useState({}); // teamId -> draft name
    // Drag players between teams (12 Oct 2026, Cheongy: "can we just drag
    // them?"). Drag any player onto a team to move them there, or onto
    // Unassigned to take them off. Every player in a team also has a "Move
    // to" dropdown. It used to appear only on touch screens, but dragging
    // isn't obvious (or doesn't work) for everyone on a computer either, so
    // since 27 Oct 2026 it shows everywhere (Liam couldn't move anyone in
    // Chrome on his PC).
    const [dragging, setDragging] = React.useState(null); // player being dragged
    const [dropKey, setDropKey] = React.useState(null);   // team id or "unassigned"
    function dropZone(key, onDropPlayer) {
      return {
        onDragOver: (e) => { if (dragging) { e.preventDefault(); if (dropKey !== key) setDropKey(key); } },
        onDragLeave: () => { if (dropKey === key) setDropKey(null); },
        onDrop: (e) => { e.preventDefault(); const p = dragging; setDragging(null); setDropKey(null); if (p) onDropPlayer(p); },
      };
    }
    // Development teams (27 Oct 2026, Liam): a player can be in one
    // development team (the 6:15 development game) and one main team (the
    // later games). Everything below works per kind: moving between main
    // teams leaves their development team alone, and vice versa.
    const [dragFromDev, setDragFromDev] = React.useState(false);
    function teamOf(player, dev) {
      const t = (board.teams || []).find((x) => !!x.isDevelopment === !!dev && x.players.some((pp) => pp.id === player.id));
      return t ? t.id : null;
    }
    function moveTo(player, teamId, dev) {
      if (teamId === "unassigned" || teamId === "none") {
        if (teamOf(player, dev) != null) call({ action: "unassign", memberEmail: player.email, development: !!dev });
        return;
      }
      const team = (board.teams || []).find((t) => t.id === Number(teamId));
      if (!team || teamOf(player, team.isDevelopment) === team.id) return;
      call({ action: "assign", memberEmail: player.email, teamId: team.id });
    }
    const dragPropsFor = (dev) => ({
      onDragStart: (p) => { setDragging(p); setDragFromDev(dev); },
      onDragEnd: () => { setDragging(null); setDropKey(null); },
    });
    const dragProps = dragPropsFor(false);

    function load() {
      setLoading(true);
      setError(null);
      return GUWH.Identity.authFetch("/api/coordinator/teams")
        .then((r) => r.json())
        .then((data) => { if (data.ok) { setBoard(data); coordChanged(); } else setError(data.error || "Something went wrong"); })
        .catch((e) => setError(String(e)))
        .finally(() => setLoading(false));
    }

    React.useEffect(() => { load(); }, []);

    async function call(body) {
      setError(null);
      try {
        const res = await GUWH.Identity.authFetch("/api/coordinator/teams", { method: "POST", body: JSON.stringify(body) });
        const data = await res.json();
        if (data.ok) { setBoard(data); coordChanged(); }
        else setError(data.error || "Something went wrong");
      } catch (e) {
        setError(String(e));
      }
    }

    function createTeam(ev) {
      ev.preventDefault();
      if (!newTeamName.trim()) return;
      call({ action: "create_team", name: newTeamName.trim(), isDevelopment: newTeamDev });
      setNewTeamName("");
      setNewTeamDev(false);
    }

    function renameTeam(teamId) {
      const name = (renaming[teamId] || "").trim();
      if (!name) return;
      call({ action: "rename_team", teamId, name });
      setRenaming((prev) => Object.assign({}, prev, { [teamId]: undefined }));
    }

    function assign(player) {
      const firstMain = board.teams.find((t) => !t.isDevelopment);
      const teamId = assignTo[player.id] || (firstMain && firstMain.id);
      if (!teamId) return;
      if (teamId === "swim" || teamId === "volunteer") return notPlaying(player, teamId);
      call({ action: "assign", memberEmail: player.email, teamId: Number(teamId) });
    }

    // Not playing after all (5 Nov 2026, Liam): someone added at the pool, or
    // already in a team, is lane swimming or volunteering instead. Changes
    // their booking and takes them out of any team for the night.
    function notPlaying(player, kind) {
      if (!window.confirm("Change " + GUWH.displayName(player) + " to " + (kind === "swim" ? "lane swim" : "volunteering") + "? They'll come out of any team, and future weeks will book them in the same way until it's changed (on their Profile, or by putting them back in a team here).")) return;
      call({ action: "book_in", memberEmail: player.email, kind });
    }
    const notPlayingOptions = () => [
      h("option", { key: "swim", value: "swim" }, "Lane swim (no team)"),
      h("option", { key: "volunteer", value: "volunteer" }, "Volunteering (no team)"),
    ];

    // Someone who said they weren't coming turned up anyway (27 Oct 2026,
    // Liam): book them in and, unless "Unassigned" was picked, place them.
    // From the Lane swim & volunteering box: playing after all, or the other
    // of the two.
    function playAfterAll(player, value) {
      if (!value) return;
      if (value === "swim" || value === "volunteer") return notPlaying(player, value);
      const team = value === "unassigned" ? null : board.teams.find((t) => String(t.id) === value);
      if (!window.confirm(GUWH.displayName(player) + " is playing" + (team ? " for " + team.name : "") + "? Future weeks will book them in to play again.")) return;
      call({ action: "book_in", memberEmail: player.email, teamId: team ? team.id : null });
    }

    // Lane swim / Volunteering (3 Nov 2026): book them in for that, no team.
    function bookInAnyway(player, value) {
      if (!value) return;
      if (value === "swim" || value === "volunteer") {
        if (!window.confirm("Book " + GUWH.displayName(player) + " in for this session as " + (value === "swim" ? "a lane swimmer" : "a volunteer") + "? Future weeks will book them in the same way until it's changed (on their Profile, or by putting them back in a team here).")) return;
        call({ action: "book_in", memberEmail: player.email, kind: value });
        return;
      }
      const team = value === "unassigned" ? null : board.teams.find((t) => String(t.id) === value);
      const where = team ? " and put them in " + team.name : "";
      if (!window.confirm("Book " + GUWH.displayName(player) + " in for this session" + where + "?")) return;
      call({ action: "book_in", memberEmail: player.email, teamId: team ? team.id : null });
    }

    if (loading) return h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Loading…");
    if (!board) return error && h("p", { className: "text-sm text-[var(--bad)]" }, error);

    const mainTeams = board.teams.filter((t) => !t.isDevelopment);
    const devTeams = board.teams.filter((t) => t.isDevelopment);

    // A player's development game team, or "No dev game". Only shown once
    // there's a development team to choose.
    function devSelect(p) {
      if (!devTeams.length) return null;
      const cur = teamOf(p, true);
      return h(
        "select",
        {
          className: inputCls + " !w-auto !py-1 text-xs flex-1 min-w-0 sm:flex-none",
          value: cur != null ? String(cur) : "none",
          "aria-label": "Development game team for " + GUWH.displayName(p),
          onChange: (e) => moveTo(p, e.target.value, true),
        },
        h("option", { value: "none" }, "No dev game"),
        devTeams.map((t) => h("option", { key: t.id, value: String(t.id) }, t.name))
      );
    }
    function mainSelect(p, team) {
      return h(
        "select",
        {
          className: inputCls + " !w-auto !py-1 text-xs flex-1 min-w-0 sm:flex-none",
          value: String(team.id),
          "aria-label": "Move " + GUWH.displayName(p) + " to",
          onChange: (e) => (e.target.value === "swim" || e.target.value === "volunteer" ? notPlaying(p, e.target.value) : moveTo(p, e.target.value, false)),
        },
        mainTeams.map((t) => h("option", { key: t.id, value: String(t.id) }, t.name)),
        h("option", { value: "unassigned" }, "Unassigned"),
        notPlayingOptions()
      );
    }

    function teamCard(team) {
      const dev = !!team.isDevelopment;
      return h(
        "div",
        Object.assign(
          { key: team.id, className: cx("rounded-2xl p-4 flex flex-col gap-3 transition", dev ? "bg-[var(--accent-12)]" : "bg-[var(--sand)]", dropKey === team.id && "ring-2 ring-[var(--accent)]") },
          dropZone(team.id, (p) => moveTo(p, team.id))
        ),
        h(
          "div",
          { className: "flex items-center justify-between gap-2" },
          renaming[team.id] != null
            ? h(
                "div",
                { className: "flex items-center gap-2 flex-1" },
                h("input", {
                  className: inputCls + " !py-1.5 text-sm",
                  value: renaming[team.id],
                  onChange: (e) => setRenaming((prev) => Object.assign({}, prev, { [team.id]: e.target.value })),
                  autoFocus: true,
                }),
                h(Button, { size: "sm", onClick: () => renameTeam(team.id) }, "Save")
              )
            : h(
                "button",
                { className: "text-left font-display font-bold text-[var(--ink)] hover:underline", onClick: () => setRenaming((prev) => Object.assign({}, prev, { [team.id]: team.name })) },
                team.name + " (" + team.players.length + ")"
              ),
          h(Button, { size: "sm", variant: "ghost", onClick: () => call({ action: "delete_team", teamId: team.id }) }, "Delete team")
        ),
        h(
          "div",
          { className: "flex flex-col gap-2" },
          team.players.length === 0
            ? h("p", { className: "text-xs text-[var(--ink-soft)]" }, "No players yet.")
            : team.players.map((p) => {
                const main = dev ? mainTeams.find((t) => t.id === teamOf(p, false)) : null;
                return h(PlayerRow, Object.assign({}, dragPropsFor(dev), {
                  key: p.id,
                  player: p,
                  fromLastWeek: (board.autoPlacedIds || []).indexOf(p.id) !== -1,
                  action: dev
                    ? h(
                        "div",
                        { className: "flex items-center gap-2 flex-wrap justify-end" },
                        // Warn, don't block (Liam): someone might only play
                        // the development game.
                        h("span", { className: cx("text-[10px] font-semibold", main ? "text-[var(--ink-soft)]" : "text-[var(--bad)]") }, main ? "Later: " + main.name : "No main team yet"),
                        devSelect(p)
                      )
                    : h("div", { className: "flex items-center gap-2 flex-wrap justify-end" }, mainSelect(p, team), devSelect(p)),
                }));
              })
        )
      );
    }

    return h(
      React.Fragment,
      null,
      error && h("p", { className: "text-sm text-[var(--bad)] mb-4" }, error),
      h("p", { className: "text-sm text-[var(--ink-soft)] max-w-md mb-6" }, "Use the dropdown next to each name to move a player to another team, or drag them there on a computer. Nothing here is visible to players until you publish."),

      // Carried forward from last week (12 Oct 2026) — see
      // _shared/carry-forward.mts. Everything stays editable until publish.
      board.copiedFrom && board.teams.length > 0 &&
        h(
          "div",
          { className: "rounded-2xl bg-[var(--accent-12)] p-4 mb-6 text-sm text-[var(--ink)]" },
          "Teams carried over from ",
          h("strong", null, GUWH.formatDate(new Date(board.copiedFrom + "T00:00:00"))),
          ". Players who book in are put back in last week's team until you publish. Move, remove, rename or delete anything you need."
        ),

      h(
        "form",
        { onSubmit: createTeam, className: "flex flex-wrap gap-3 items-end mb-6" },
        h(FormField, { label: "New team name" }, h("input", { className: inputCls, value: newTeamName, onChange: (e) => setNewTeamName(e.target.value), placeholder: newTeamDev ? "e.g. Dev Team 1" : "e.g. Freedivers" })),
        h(
          "label",
          { className: "flex items-center gap-2 text-sm text-[var(--ink)] pb-3" },
          h("input", { type: "checkbox", checked: newTeamDev, onChange: (e) => setNewTeamDev(e.target.checked) }),
          "Development team"
        ),
        h(Button, { type: "submit" }, h(Icon, { name: "plus", size: 16 }), "Add team")
      ),

      (board.unassigned.length > 0 || (dragging && teamOf(dragging, dragFromDev) != null)) &&
        h(
          "div",
          Object.assign(
            { className: cx("rounded-2xl bg-[var(--warn-10)] p-5 mb-6 transition", dropKey === "unassigned" && "ring-2 ring-[var(--accent)]") },
            dropZone("unassigned", (p) => moveTo(p, "unassigned", dragFromDev))
          ),
          h("h3", { className: "font-display font-bold text-[var(--ink)] mb-3" }, "Unassigned (" + board.unassigned.length + ")"),
          mainTeams.length === 0
            ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Create a team above before assigning players.")
            : h(
                "div",
                { className: "flex flex-col gap-2" },
                board.unassigned.map((p) =>
                  h(PlayerRow, Object.assign({}, dragProps, {
                    key: p.id,
                    player: p,
                    action: h(
                      "div",
                      { className: "flex items-center gap-2 flex-wrap justify-end" },
                      h(
                        "select",
                        { className: inputCls + " !w-auto !py-1.5 text-sm", value: assignTo[p.id] || mainTeams[0].id, onChange: (e) => setAssignTo((prev) => Object.assign({}, prev, { [p.id]: e.target.value })) },
                        mainTeams.map((t) => h("option", { key: t.id, value: t.id }, t.name)),
                        notPlayingOptions()
                      ),
                      h(Button, { size: "sm", onClick: () => assign(p) }, (assignTo[p.id] === "swim" || assignTo[p.id] === "volunteer") ? "Change" : "Assign"),
                      devSelect(p)
                    ),
                  }))
                )
              )
        ),

      board.teams.length === 0
        ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "No teams yet — add one above.")
        : // Full-width team cards (11 Nov 2026, Liam): one line per player -
          // two columns left too little room for the name, tags and dropdowns.
          mainTeams.length > 0 && h("div", { className: "flex flex-col gap-5" }, mainTeams.map(teamCard)),

      devTeams.length > 0 &&
        h(
          "div",
          { className: "mt-8" },
          h("h3", { className: "font-display font-bold text-[var(--ink)] mb-1" }, "Development teams"),
          h("p", { className: "text-xs text-[var(--ink-soft)] mb-3" }, "For the development game. Each player here also keeps their main team for the later games."),
          h("div", { className: "flex flex-col gap-5" }, devTeams.map(teamCard))
        ),

      // Lane swim & volunteering (5 Nov 2026): so they can be put back in
      // a team if they're playing after all. Doing so makes playing their
      // default again.
      (board.notPlaying || []).length > 0 &&
        h(
          "div",
          { className: "rounded-2xl bg-white ring-1 ring-black/5 p-5 mt-6" },
          h("h3", { className: "font-display font-bold text-[var(--ink)] mb-1" }, "Lane swim & volunteering (" + board.notPlaying.length + ")"),
          h("p", { className: "text-xs text-[var(--ink-soft)] mb-3" }, "Booked in but not playing. Playing after all? Pick a team next to their name. Future weeks will book them in to play again."),
          h(
            "div",
            { className: "flex flex-col gap-2" },
            board.notPlaying.map((p) =>
              h(PlayerRow, {
                key: p.id,
                player: p,
                action: h(
                  "div",
                  { className: "flex items-center gap-2 flex-wrap justify-end" },
                  h("span", { className: "text-[10px] font-semibold text-[var(--ink-soft)]" }, p.kind === "swim" ? "Lane swim" : "Volunteering"),
                  h(
                    "select",
                    {
                      className: inputCls + " !w-auto !py-1 text-xs",
                      value: "",
                      "aria-label": "Move " + GUWH.displayName(p) + " to a team",
                      onChange: (e) => playAfterAll(p, e.target.value),
                    },
                    h("option", { value: "" }, "Playing? Move to…"),
                    board.teams.map((t) => h("option", { key: t.id, value: String(t.id) }, t.name)),
                    h("option", { value: "unassigned" }, "Unassigned"),
                    p.kind === "swim" ? h("option", { value: "volunteer" }, "Volunteering (no team)") : h("option", { value: "swim" }, "Lane swim (no team)")
                  )
                ),
              })
            )
          )
        ),

      // Said they're not coming. Kept at the bottom, out of the way, but
      // here so the coordinator can still place them if they turn up.
      (board.notAttending || []).length > 0 &&
        h(
          "div",
          { className: "rounded-2xl bg-white ring-1 ring-black/5 p-5 mt-6" },
          h("h3", { className: "font-display font-bold text-[var(--ink)] mb-1" }, "Not attending (" + board.notAttending.length + ")"),
          h("p", { className: "text-xs text-[var(--ink-soft)] mb-3" }, "These players said they're not coming. If one turns up anyway, pick a team next to their name to book them in and place them, or Lane swim or Volunteering if they're not playing."),
          h(
            "div",
            { className: "flex flex-col gap-2" },
            board.notAttending.map((p) => {
              const stillIn = p.teamId && board.teams.find((t) => t.id === p.teamId);
              return h(PlayerRow, {
                key: p.id,
                player: p,
                action: h(
                  "div",
                  { className: "flex items-center gap-2 flex-wrap justify-end" },
                  stillIn && h("span", { className: "text-[10px] font-semibold text-[var(--bad)]" }, "Still in " + stillIn.name),
                  h(
                    "select",
                    {
                      className: inputCls + " !w-auto !py-1 text-xs",
                      value: "",
                      "aria-label": "Book " + GUWH.displayName(p) + " in and move to",
                      onChange: (e) => bookInAnyway(p, e.target.value),
                    },
                    h("option", { value: "" }, "Turned up? Move to…"),
                    board.teams.map((t) => h("option", { key: t.id, value: String(t.id) }, t.name)),
                    h("option", { value: "unassigned" }, "Unassigned"),
                    h("option", { value: "swim" }, "Lane swim (no team)"),
                    h("option", { value: "volunteer" }, "Volunteering (no team)")
                  )
                ),
              });
            })
          )
        )
    );
  }

  // ---------------------------------------------------------------- Timetable
  //
  // Timetable-first builder: the coordinator adds ordered rows (non-game
  // activities, or Game rows), then drags teams from the Available Teams
  // panel into up to four slots per Game row — Pool A and Pool B each run
  // their own Black-stick/White-stick matchup, simultaneously. Every drop
  // zone also has a plain <select> fallback, so nothing here requires a
  // mouse-drag to operate.
  function timeInputToMin(value) {
    // value like "18:15" -> minutes since a 6:00pm session start, or null.
    if (!value) return null;
    const [h1, m1] = value.split(":").map(Number);
    if (Number.isNaN(h1) || Number.isNaN(m1)) return null;
    return (h1 - 18) * 60 + m1;
  }
  function minToTimeInput(min) {
    if (min == null) return "";
    const base = new Date(2000, 0, 1, 18, 0, 0);
    base.setMinutes(base.getMinutes() + min);
    return String(base.getHours()).padStart(2, "0") + ":" + String(base.getMinutes()).padStart(2, "0");
  }
  function minToClock(min) {
    if (min == null) return null;
    const base = new Date(2000, 0, 1, 18, 0, 0);
    base.setMinutes(base.getMinutes() + min);
    let hr = base.getHours();
    const m = base.getMinutes();
    const suffix = hr >= 12 ? "pm" : "am";
    hr = hr % 12 || 12;
    return hr + ":" + String(m).padStart(2, "0") + suffix;
  }

  // ---- Available Teams panel: draggable chips, source of every team slot ----
  function AvailableTeamsPanel({ teams, setDrag }) {
    return h(
      "div",
      { className: "rounded-2xl bg-[var(--sand)] p-4 mb-6" },
      h("p", { className: "text-xs font-bold uppercase tracking-wide text-[var(--ink-soft)] mb-1" }, "Available Teams"),
      h("p", { className: "text-xs text-[var(--ink-soft)] mb-3" }, "Drag a team onto a White or Black stick slot below, or use the dropdown on the slot itself."),
      teams.length === 0
        ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Create teams in the Teams tab first.")
        : h(
            "div",
            { className: "flex flex-wrap gap-2" },
            teams.map((t) =>
              h(
                "div",
                {
                  key: t.id,
                  draggable: true,
                  onDragStart: () => setDrag({ source: "panel", teamId: t.id, teamName: t.name }),
                  onDragEnd: () => setDrag(null),
                  className: "rounded-xl bg-white ring-1 ring-black/10 px-3 py-2 cursor-grab select-none active:cursor-grabbing",
                  title: "Drag onto a team slot",
                },
                h("p", { className: "text-sm font-bold text-[var(--ink)]" }, t.name),
                h(
                  "p",
                  { className: "text-[10px] text-[var(--ink-soft)]" },
                  t.playerCount + " player" + (t.playerCount === 1 ? "" : "s")
                ),
                (t.gradeCounts && t.gradeCounts.length > 0 || t.ungraded > 0) &&
                  h(
                    "p",
                    { className: "text-[10px] text-[var(--ink-soft)]" },
                    // Balance, not just which grades are present — e.g. "2×A, 1×B".
                    [
                      ...(t.gradeCounts || []).map((g) => g.count + "×" + g.grade),
                      ...(t.ungraded > 0 ? [t.ungraded + "× ungraded"] : []),
                    ].join(", ")
                  )
              )
            )
          )
    );
  }

  // ---- One White/Black stick drop zone: drag target + accessible <select> ----
  function TeamSlot({ rowId, pool, slot, cur, teams, drag, setDrag, dragOverKey, setDragOverKey, onAssign, onSwapOrMove }) {
    const key = rowId + ":" + pool + ":" + slot;
    const isOver = dragOverKey === key;

    function handleSelectChange(e) {
      const val = e.target.value;
      const newTeamId = val === "" ? null : Number(val);
      if (newTeamId === (cur ? cur.id : null)) return;
      if (cur && newTeamId != null) {
        const newName = (teams.find((t) => t.id === newTeamId) || {}).name || "that team";
        if (!window.confirm("Replace " + cur.name + " with " + newName + " here?")) return;
      }
      onAssign(rowId, pool, slot, newTeamId);
    }

    function handleDrop(e) {
      e.preventDefault();
      e.stopPropagation();
      setDragOverKey(null);
      if (!drag) return;
      const isSameSlot = drag.source === "slot" && drag.rowId === rowId && drag.pool === pool && drag.slot === slot;
      if (isSameSlot) { setDrag(null); return; }
      if (cur && drag.teamId !== cur.id) {
        if (!window.confirm("Replace " + cur.name + " with " + drag.teamName + " here?")) { setDrag(null); return; }
      }
      if (drag.source === "slot" && drag.rowId === rowId) {
        onSwapOrMove(rowId, drag.pool, drag.slot, pool, slot);
      } else {
        onAssign(rowId, pool, slot, drag.teamId);
      }
      setDrag(null);
    }

    return h(
      "div",
      {
        draggable: !!cur,
        onDragStart: (e) => { e.stopPropagation(); if (cur) setDrag({ source: "slot", rowId, pool, slot, teamId: cur.id, teamName: cur.name }); },
        onDragEnd: () => setDrag(null),
        onDragOver: (e) => { e.preventDefault(); e.stopPropagation(); if (dragOverKey !== key) setDragOverKey(key); },
        onDragLeave: () => setDragOverKey((k) => (k === key ? null : k)),
        onDrop: handleDrop,
        className: cx(
          "rounded-lg border-2 p-2 flex flex-col gap-1 min-h-[54px] justify-center transition",
          isOver ? "border-[var(--accent)] bg-[var(--accent)]/10" : cur ? "border-transparent bg-white" : "border-dashed border-black/15 bg-white/70"
        ),
      },
      h("p", { className: "text-[9px] font-bold uppercase tracking-wide text-[var(--ink-soft)]" }, slot === "black" ? "Black stick" : "White stick"),
      h(
        "div",
        { className: "flex items-center gap-1" },
        h(
          "select",
          { className: inputCls + " !py-1 !text-xs !w-full", value: cur ? cur.id : "", onChange: handleSelectChange },
          h("option", { value: "" }, "— empty —"),
          teams.map((t) => h("option", { key: t.id, value: t.id }, t.name))
        ),
        cur && h("button", { type: "button", onClick: () => onAssign(rowId, pool, slot, null), className: "opacity-60 hover:opacity-100 shrink-0", title: "Clear this slot" }, h(Icon, { name: "x", size: 12 }))
      )
    );
  }

  // ---- Per-pool referee picker: eligible-only by default, reasons on request ----
  function RefereeSelector({ rowId, pool, title, poolGame, onAssign, onUnassign }) {
    const [showUnavailable, setShowUnavailable] = React.useState(false);
    const [pick, setPick] = React.useState("");
    const eligible = poolGame.eligible || [];
    const unavailable = poolGame.unavailable || [];
    const REASON_LABEL = {
      playing_this_row: "Playing in this game",
      playing_overlapping_game: "Playing another game at this time",
      refereeing_other_pool: "Already refereeing the other pool",
      refereeing_overlapping_game: "Already refereeing another game at this time",
      not_confirmed: "Not confirmed as attending",
    };

    return h(
      "div",
      { className: "flex flex-col gap-1.5" },
      h("p", { className: "text-[10px] font-bold uppercase tracking-wide text-[var(--ink-soft)]" }, (title && title !== pool ? "" : pool + " ") + "Referees"),
      poolGame.referees.length === 0
        ? h("p", { className: "text-xs text-[var(--ink-soft)]" }, "None picked yet.")
        : h(
            "div",
            { className: "flex flex-wrap gap-1.5" },
            poolGame.referees.map((p) =>
              h(
                Pill,
                { key: p.id, tone: "dark", className: "!py-0.5 !text-xs flex items-center gap-1" },
                GUWH.displayName(p),
                h("button", { type: "button", onClick: () => onUnassign(rowId, pool, p.id), className: "opacity-70 hover:opacity-100", title: "Remove" }, h(Icon, { name: "x", size: 10 }))
              )
            )
          ),
      eligible.length === 0
        ? h("p", { className: "text-xs text-[var(--ink-soft)]" }, "No eligible referees available right now.")
        : h(
            "div",
            { className: "flex items-center gap-2" },
            h(
              "select",
              { className: inputCls + " !w-auto !py-1 !text-xs", value: pick || eligible[0].id, onChange: (e) => setPick(e.target.value) },
              eligible.map((p) =>
                h(
                  "option",
                  { key: p.id, value: p.id },
                  GUWH.displayName(p) + (p.team ? " (" + p.team + ")" : "") + (p.refereedTonight > 0 ? " - reffed once already tonight" : "")
                )
              )
            ),
            h(
              Button,
              { type: "button", size: "sm", variant: "secondary", onClick: () => { onAssign(rowId, pool, pick || eligible[0].id); setPick(""); } },
              "Add ref"
            )
          ),
      unavailable.length > 0 &&
        h(
          "button",
          { type: "button", className: "text-[10px] text-[var(--ink-soft)] underline text-left w-fit", onClick: () => setShowUnavailable((v) => !v) },
          showUnavailable ? "Hide unavailable people" : "Show unavailable people (" + unavailable.length + ")"
        ),
      showUnavailable &&
        h(
          "div",
          { className: "flex flex-col gap-0.5 mt-0.5" },
          unavailable.map((p) =>
            h(
              "p",
              { key: p.id, className: "text-[10px] text-[var(--ink-soft)]" },
              GUWH.displayName(p) + " — " + (REASON_LABEL[p.reason] || p.detail)
            )
          )
        )
    );
  }

  // ---- One pool's whole block: two slots + its referee picker ----
  function PoolBlock({ rowId, pool, title, poolGame, teams, drag, setDrag, dragOverKey, setDragOverKey, onAssignTeam, onSwapOrMove, onAssignRef, onUnassignRef }) {
    return h(
      "div",
      { className: "flex-1 min-w-[240px] rounded-xl bg-[var(--sand)] p-3 flex flex-col gap-2.5" },
      h("p", { className: "text-xs font-bold text-[var(--ink)]" }, title || pool),
      h(
        "div",
        { className: "grid grid-cols-2 gap-2" },
        // White before black everywhere (27 Oct 2026, Liam).
        h(TeamSlot, { rowId, pool, slot: "white", cur: poolGame.white, teams, drag, setDrag, dragOverKey, setDragOverKey, onAssign: onAssignTeam, onSwapOrMove }),
        h(TeamSlot, { rowId, pool, slot: "black", cur: poolGame.black, teams, drag, setDrag, dragOverKey, setDragOverKey, onAssign: onAssignTeam, onSwapOrMove })
      ),
      h(RefereeSelector, { rowId, pool, title, poolGame, onAssign: onAssignRef, onUnassign: onUnassignRef })
    );
  }

  // ---- One timetable row: non-game activity, or a Game row with 2 pools ----
  function RowCard({ row, teams, drag, setDrag, dragOverKey, setDragOverKey, draggingRowId, setDraggingRowId, onRowDrop, onUpdateRow, onDuplicate, onRemoveOrArchive, onClearTeams, onAssignTeam, onSwapOrMove, onAssignRef, onUnassignRef, onSetGameCount, rowErrors, registerRef }) {
    const [label, setLabel] = React.useState(row.label);
    const [notes, setNotes] = React.useState(row.notes || "");

    function commitLabel() {
      const trimmed = label.trim();
      if (trimmed && trimmed !== row.label) onUpdateRow(row, { label: trimmed });
      else setLabel(row.label);
    }
    // Game rows have notes too (11 Nov 2026, Liam): players see them under
    // the game on the timetable, and a duplicated row brings its notes
    // along, so they need to be editable.
    const notesInput = h("input", {
      className: inputCls + " text-sm",
      "aria-label": "Notes for " + (row.label || "this row"),
      placeholder: row.rowType === "game" ? "Optional notes players see under this game" : "Optional notes (e.g. bring a plate, meet at the BBQ area)",
      value: notes,
      onChange: (e) => setNotes(e.target.value),
      onBlur: commitNotes,
    });
    function commitNotes() {
      const trimmed = notes.trim();
      if (trimmed !== (row.notes || "")) onUpdateRow(row, { notes: trimmed || null });
    }

    // Start time and minutes are edited locally and saved once, on blur or
    // Enter (27 Oct 2026, Liam). Saving every keystroke made the boxes jump:
    // replies came back out of order and overwrote newer typing, and the
    // server re-sorts rows by start time on each save, so a half-typed time
    // moved the card mid-edit.
    const [time, setTime] = React.useState(minToTimeInput(row.startMin));
    const [dur, setDur] = React.useState(row.durationMin == null ? "" : String(row.durationMin));
    React.useEffect(() => { setTime(minToTimeInput(row.startMin)); }, [row.startMin]);
    React.useEffect(() => { setDur(row.durationMin == null ? "" : String(row.durationMin)); }, [row.durationMin]);

    function commitTime() {
      const startMin = timeInputToMin(time);
      // A blank or half-typed time puts the old one back rather than
      // clearing it.
      if (startMin == null) { setTime(minToTimeInput(row.startMin)); return; }
      if (startMin !== row.startMin) onUpdateRow(row, { startMin });
    }
    function commitDur() {
      const durationMin = dur.trim() === "" ? null : Math.max(0, Math.round(Number(dur)));
      if (Number.isNaN(durationMin)) { setDur(row.durationMin == null ? "" : String(row.durationMin)); return; }
      if (durationMin !== row.durationMin) onUpdateRow(row, { durationMin });
    }
    const blurOnEnter = (e) => { if (e.key === "Enter") e.target.blur(); };

    const isGame = row.rowType === "game";
    // Which pool(s) the row uses (10 Nov 2026, Liam): one game in Pool A,
    // one game in Pool B, or both pools at once (12 Oct 2026, Cheongy).
    const pools = row.gameCount === 1 ? [row.singlePool === "Pool B" ? "Pool B" : "Pool A"] : ["Pool A", "Pool B"];
    const poolChoice = pools.length === 2 ? "both" : pools[0];
    const poolGameFor = (pool) => (row.poolGames || []).find((p) => p.pool === pool) || { pool, black: null, white: null, referees: [], eligible: [], unavailable: [] };

    // Going from both pools to one drops the other pool's teams, referees
    // and any score, so it asks first when there's something to lose.
    // Moving a one-game row to the other pool keeps its teams.
    function choosePools(choice) {
      if (choice === poolChoice) return;
      if (choice !== "both" && pools.length === 2) {
        const lost = poolGameFor(choice === "Pool A" ? "Pool B" : "Pool A");
        if (lost.black || lost.white || (lost.referees || []).length) {
          if (!window.confirm("Switch to one game in " + choice + "? " + lost.pool + "'s teams and referees for this row will be removed.")) return;
        }
      }
      onSetGameCount(row, choice === "both" ? 2 : 1, choice === "both" ? null : choice);
    }

    return h(
      "div",
      {
        ref: registerRef,
        draggable: true,
        onDragStart: (e) => { e.stopPropagation(); setDraggingRowId(row.id); },
        onDragOver: (e) => e.preventDefault(),
        onDrop: (e) => { e.preventDefault(); if (draggingRowId != null && draggingRowId !== row.id) onRowDrop(draggingRowId, row.id); },
        className: cx("rounded-2xl p-4 flex flex-col gap-3 transition", rowErrors.length > 0 ? "bg-[#fff6e8] ring-2 ring-[#e0a020]" : "bg-white ring-1 ring-black/5"),
      },
      h(
        "div",
        { className: "flex items-start justify-between gap-3 flex-wrap" },
        h(
          "div",
          { className: "flex items-center gap-2 flex-wrap flex-1 min-w-[200px]" },
          h(Icon, { name: "grip", size: 16, className: "text-[var(--ink-soft)] cursor-grab shrink-0" }),
          h(Pill, { tone: isGame ? "accent" : "dark", className: "!py-0.5 shrink-0" }, row.rowTypeLabel),
          h("input", {
            className: "font-display font-bold text-[var(--ink)] bg-transparent border-b border-transparent hover:border-black/10 focus:border-black/20 focus:outline-none min-w-[140px]",
            value: label,
            onChange: (e) => setLabel(e.target.value),
            onBlur: commitLabel,
          }),
          row.published && h(Pill, { tone: "good", className: "!py-0.5" }, "Published")
        ),
        h(
          "div",
          { className: "flex items-center gap-1.5 shrink-0" },
          isGame && h(Button, { size: "sm", variant: "ghost", onClick: () => onClearTeams(row) }, "Clear teams"),
          h(Button, { size: "sm", variant: "ghost", onClick: () => onDuplicate(row) }, "Duplicate"),
          h(Button, { size: "sm", variant: "ghost", onClick: () => onRemoveOrArchive(row) }, row.published ? "Archive" : "Remove")
        )
      ),
      h(
        "div",
        { className: "flex flex-wrap items-center gap-3" },
        h("input", {
          type: "time",
          className: inputCls + " !w-auto !py-1.5 text-sm",
          value: time,
          onChange: (e) => setTime(e.target.value),
          onBlur: commitTime,
          onKeyDown: blurOnEnter,
        }),
        h("input", {
          type: "number",
          min: "0",
          placeholder: "min",
          className: inputCls + " !w-20 !py-1.5 text-sm",
          value: dur,
          onChange: (e) => setDur(e.target.value),
          onBlur: commitDur,
          onKeyDown: blurOnEnter,
        }),
        row.startMin != null && row.durationMin != null && h("span", { className: "text-xs text-[var(--ink-soft)]" }, "ends " + minToClock(row.startMin + row.durationMin)),
        isGame &&
          h(
            "div",
            { className: "inline-flex rounded-full ring-1 ring-black/10 p-0.5 bg-white ml-auto", role: "group", "aria-label": "Pool" },
            [["Pool A", "Pool A"], ["Pool B", "Pool B"], ["both", "Both pools"]].map(([choice, text]) =>
              h(
                "button",
                {
                  key: choice,
                  type: "button",
                  "aria-pressed": poolChoice === choice,
                  onClick: () => choosePools(choice),
                  className: cx("rounded-full px-3 py-1 text-xs font-semibold transition", poolChoice === choice ? "bg-[var(--navy)] text-white" : "text-[var(--ink-soft)] hover:text-[var(--ink)]"),
                },
                text
              )
            )
          )
      ),
      !isGame && notesInput,
      isGame &&
        h(
          "div",
          { className: "flex flex-col sm:flex-row gap-3" },
          pools.map((pool) => h(PoolBlock, { key: pool, rowId: row.id, pool, poolGame: poolGameFor(pool), teams, drag, setDrag, dragOverKey, setDragOverKey, onAssignTeam, onSwapOrMove, onAssignRef, onUnassignRef }))
        ),
      isGame && notesInput,
      rowErrors.length > 0 &&
        h(
          "div",
          { className: "flex flex-col gap-1 mt-1" },
          rowErrors.map((e, i) => h("p", { key: i, className: "text-xs text-[#8a5a12] font-semibold" }, "⚠ " + e.message))
        )
    );
  }

  // ---- Validation summary banner: blocking issues, with jump-to-row ----
  function ValidationSummary({ validation, onJump }) {
    if (!validation || validation.length === 0) {
      return h("div", { className: "rounded-xl bg-[var(--good-15)] text-[var(--good-dark)] px-4 py-3 text-sm font-semibold mb-6" }, "No blocking issues — this timetable can be published.");
    }
    return h(
      "div",
      { className: "rounded-xl bg-[#fff6e8] ring-2 ring-[#e0a020] p-4 mb-6 flex flex-col gap-2" },
      h("p", { className: "text-sm font-bold text-[#8a5a12]" }, validation.length + " issue" + (validation.length === 1 ? "" : "s") + " must be fixed before this can be published:"),
      validation.map((e, i) =>
        h(
          "button",
          { key: i, type: "button", onClick: () => onJump(e.rowId), className: "text-left text-xs text-[#8a5a12] underline hover:no-underline" },
          e.message
        )
      )
    );
  }

  const ROW_TYPE_DEFAULT_LABEL = {
    set_up: "Set Up", warm_up: "Warm Up", game_briefing: "Game Briefing", game: "Game",
    game_changeover: "Game Changeover", skills_development: "Skills Development", pack_up: "Pack Up", custom: "",
  };

  // Builder rows -> the shape the public Game Board uses (12 Oct 2026). The
  // preview used to pass builder rows straight in, which have rowType /
  // black.name rather than isGame / blackTeamName, so game rows previewed
  // as blank labels.
  function toPublicRows(rows) {
    return (rows || []).map((r) => ({
      id: r.id,
      label: r.label,
      notes: r.notes,
      startMin: r.startMin,
      durationMin: r.durationMin,
      isGame: r.rowType === "game",
      gameCount: r.gameCount,
      singlePool: r.singlePool,
      poolGames: (r.poolGames || []).map((pg) => ({
        pool: pg.pool,
        blackTeamName: pg.black ? pg.black.name : null,
        whiteTeamName: pg.white ? pg.white.name : null,
        referees: pg.referees || [],
      })),
    }));
  }

  // ---- Saved timetables (28 Oct 2026, Liam) ----
  // Load A/B/C round (or any timetable saved by name) into this week in one
  // go, or save this week's timetable by name to use again. Server side is
  // apply_template / save_template / delete_template in
  // coordinator-schedule.mts.
  function TemplatesPanel({ data, call }) {
    const templates = data.templates || [];
    // The rounds rotate A, B, C: suggest the one after last week's.
    const suggested = React.useMemo(() => {
      const m = data.lastTemplate && /^([a-z]) round$/i.exec(data.lastTemplate.name);
      if (!m) return null;
      const byName = (n) => templates.find((t) => t.name.toLowerCase() === n);
      return byName(String.fromCharCode(m[1].toLowerCase().charCodeAt(0) + 1) + " round") || byName("a round") || null;
    }, [data.lastTemplate, templates]);
    const [selected, setSelected] = React.useState("");
    const sel = templates.find((t) => String(t.id) === selected) || suggested || templates[0] || null;

    function load() {
      if (sel && window.confirm('Replace this week\'s timetable with "' + sel.name + '"? Every row below is replaced (rows already published are archived, not deleted).')) {
        call({ action: "apply_template", templateId: sel.id });
      }
    }
    function saveAs() {
      const name = window.prompt("Save this week's timetable as:", data.currentTemplate || "");
      if (name == null || !name.trim()) return;
      const clash = templates.find((t) => t.name.toLowerCase() === name.trim().toLowerCase());
      if (clash && !window.confirm('Replace the saved timetable "' + clash.name + '" with this week\'s?')) return;
      call({ action: "save_template", name: clash ? clash.name : name.trim(), overwrite: !!clash });
    }
    function remove() {
      if (sel && window.confirm('Delete the saved timetable "' + sel.name + '"? This week\'s timetable isn\'t changed.')) {
        setSelected("");
        call({ action: "delete_template", templateId: sel.id });
      }
    }

    const status = [
      "This week: " + (data.currentTemplate || "not loaded from a saved timetable"),
      data.lastTemplate && "Last used: " + data.lastTemplate.name + " (" + GUWH.formatDate(new Date(data.lastTemplate.sessionDate + "T00:00:00")) + ")",
    ].filter(Boolean).join(" · ");

    return h(
      "div",
      { className: "rounded-2xl bg-white ring-1 ring-black/5 p-5 mb-4 flex flex-col gap-3" },
      h(
        "div",
        { className: "flex flex-wrap items-end gap-3" },
        templates.length > 0
          ? h(
              FormField,
              { label: "Round / saved timetable" },
              h(
                "select",
                { className: inputCls + " !w-56", value: sel ? String(sel.id) : "", onChange: (e) => setSelected(e.target.value) },
                templates.map((t) => h("option", { key: t.id, value: String(t.id) }, t.name + (suggested && t.id === suggested.id ? " (next)" : "")))
              )
            )
          : h("p", { className: "text-sm text-[var(--ink-soft)]" }, "No saved timetables yet."),
        sel && h(Button, { size: "sm", onClick: load }, "Load"),
        h(Button, { size: "sm", variant: "secondary", onClick: saveAs }, "Save current as…"),
        sel && h(Button, { size: "sm", variant: "ghost", onClick: remove }, "Delete")
      ),
      h("p", { className: "text-xs text-[var(--ink-soft)]" }, status + ". Loading replaces the whole timetable below; teams are matched by name."),
      (data.notices || []).length > 0 &&
        h("div", { className: "rounded-xl bg-[var(--accent-12)] p-3 text-sm text-[var(--ink)] flex flex-col gap-1" }, data.notices.map((n, i) => h("p", { key: i }, n)))
    );
  }

  function ScheduleTab() {
    const [data, setData] = React.useState(null);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState(null);
    const [showArchived, setShowArchived] = React.useState(false);
    const [preview, setPreview] = React.useState(false);
    const [addForm, setAddForm] = React.useState({ rowType: "game", label: "", labelTouched: false, time: "", timeTouched: false, durationMin: "20", notes: "", pools: "Pool A" });
    const [drag, setDrag] = React.useState(null);
    const [dragOverKey, setDragOverKey] = React.useState(null);
    const [draggingRowId, setDraggingRowId] = React.useState(null);
    const [highlightRowId, setHighlightRowId] = React.useState(null);
    const rowRefs = React.useRef({});

    function load() {
      setLoading(true);
      setError(null);
      return GUWH.Identity.authFetch("/api/coordinator/schedule")
        .then((r) => r.json())
        .then((d) => (d.ok ? setData(d) : setError(d.error || "Something went wrong")))
        .catch((e) => setError(String(e)))
        .finally(() => setLoading(false));
    }

    React.useEffect(() => { load(); }, []);

    async function call(body) {
      setError(null);
      try {
        const res = await GUWH.Identity.authFetch("/api/coordinator/schedule", { method: "POST", body: JSON.stringify(body) });
        const d = await res.json();
        if (d.ok) { setData(d); coordChanged(); }
        else setError(d.error || "Something went wrong");
      } catch (e) {
        setError(String(e));
      }
    }

    // Suggest a start time for the next row from the last one's end time,
    // unless the organiser has already typed their own time in this form.
    React.useEffect(() => {
      if (!data || addForm.timeTouched) return;
      const rows = data.rows || [];
      if (rows.length === 0) return;
      const last = rows[rows.length - 1];
      if (last.startMin != null && last.durationMin != null) {
        setAddForm((f) => (f.timeTouched ? f : Object.assign({}, f, { time: minToTimeInput(last.startMin + last.durationMin) })));
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data && data.rows && data.rows.length]);

    function onRowTypeChange(rowType) {
      const info = (data.rowTypes || []).find((r) => r.value === rowType);
      setAddForm((f) =>
        Object.assign({}, f, {
          rowType,
          label: f.labelTouched ? f.label : ROW_TYPE_DEFAULT_LABEL[rowType] || "",
          durationMin: info && info.defaultDurationMin != null ? String(info.defaultDurationMin) : f.durationMin,
        })
      );
    }

    function addRow(ev) {
      ev.preventDefault();
      if (addForm.rowType === "custom" && !addForm.label.trim()) return;
      call({
        action: "add_row",
        rowType: addForm.rowType,
        label: addForm.label.trim(),
        startMin: timeInputToMin(addForm.time),
        durationMin: addForm.durationMin === "" ? null : Number(addForm.durationMin),
        notes: addForm.notes.trim() || null,
        gameCount: addForm.pools === "both" ? 2 : 1,
        pool: addForm.pools === "both" ? null : addForm.pools,
      });
      // Keep the pool choice for the next row — usually the same all night.
      setAddForm((f) => ({ rowType: "game", label: "", labelTouched: false, time: "", timeTouched: false, durationMin: "20", notes: "", pools: f.pools }));
    }

    function updateRow(row, patch) {
      call(Object.assign({ action: "update_row", rowId: row.id, rowType: row.rowType, label: row.label, startMin: row.startMin, durationMin: row.durationMin, notes: row.notes }, patch));
    }
    function duplicateRow(row) { call({ action: "duplicate_row", rowId: row.id }); }
    function setGameCount(row, gameCount, pool) { call({ action: "set_game_count", rowId: row.id, gameCount, pool }); }
    function removeOrArchive(row) {
      if (row.published) {
        if (window.confirm('Archive "' + row.label + '"? It already went out to players, so it\'ll be hidden rather than deleted.')) call({ action: "archive_row", rowId: row.id });
      } else if (window.confirm('Remove "' + row.label + '" from the timetable?')) {
        call({ action: "remove_row", rowId: row.id });
      }
    }
    function unarchiveRow(row) { call({ action: "unarchive_row", rowId: row.id }); }
    function clearTeams(row) {
      if (window.confirm('Clear every team from "' + row.label + '"?')) call({ action: "clear_row_teams", rowId: row.id });
    }
    function assignTeam(rowId, pool, slot, teamId) { call({ action: "assign_team", rowId, pool, slot, teamId }); }
    function swapOrMove(rowId, poolA, slotA, poolB, slotB) { call({ action: "swap_teams", rowId, poolA, slotA, poolB, slotB }); }
    function assignRef(rowId, pool, memberId) { call({ action: "assign_referee", rowId, pool, memberId }); }
    function unassignRef(rowId, pool, memberId) { call({ action: "unassign_referee", rowId, pool, memberId }); }

    function handleRowDrop(sourceId, targetId) {
      const ids = (data.rows || []).map((r) => r.id);
      const withoutSource = ids.filter((id) => id !== sourceId);
      const targetIndex = withoutSource.indexOf(targetId);
      withoutSource.splice(targetIndex, 0, sourceId);
      call({ action: "reorder_rows", orderedIds: withoutSource });
      setDraggingRowId(null);
    }

    function jumpToRow(rowId) {
      const el = rowRefs.current[rowId];
      if (el && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightRowId(rowId);
      setTimeout(() => setHighlightRowId((cur) => (cur === rowId ? null : cur)), 1600);
    }

    if (loading) return h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Loading…");
    if (!data) return error && h("p", { className: "text-sm text-[var(--bad)]" }, error);

    const errorsByRow = {};
    (data.validation || []).forEach((e) => {
      if (!errorsByRow[e.rowId]) errorsByRow[e.rowId] = [];
      errorsByRow[e.rowId].push(e);
    });

    if (preview) {
      return h(
        React.Fragment,
        null,
        h(
          "div",
          { className: "flex items-center justify-between mb-6" },
          h("h3", { className: "font-display text-lg font-bold text-[var(--ink)]" }, "Preview — what players will see once published"),
          h(Button, { size: "sm", variant: "secondary", onClick: () => setPreview(false) }, "Back to editing")
        ),
        h("div", { className: "rounded-2xl border-2 border-black/5 p-5 sm:p-6" }, h(GUWH.Pages.PublicTimetable, { rows: toPublicRows(data.rows) }))
      );
    }

    return h(
      React.Fragment,
      null,
      error && h("p", { className: "text-sm text-[var(--bad)] mb-4" }, error),
      h(
        "div",
        { className: "flex flex-wrap items-center justify-between gap-3 mb-4" },
        h("p", { className: "text-sm text-[var(--ink-soft)] max-w-md" }, "Build the night as a sequence of rows, then drag teams from Available Teams into each game. Each game row is one game in Pool A or Pool B, or two at once in both pools."),
        h(Button, { size: "sm", variant: "secondary", onClick: () => setPreview(true) }, h(Icon, { name: "share", size: 14 }), "Preview public timetable")
      ),

      h(TemplatesPanel, { data, call }),

      // Last week's format (12 Oct 2026): the server copies the previous
      // week's row layout into an empty new week once. Say so, and offer a
      // clean slate. Not once a saved timetable has been loaded over it.
      data.copiedFrom && !data.currentTemplate && data.rows.length > 0 &&
        h(
          "div",
          { className: "rounded-2xl bg-[var(--accent-12)] p-4 mb-4 flex flex-wrap items-center justify-between gap-3" },
          h(
            "p",
            { className: "text-sm text-[var(--ink)]" },
            "Layout copied from ",
            h("strong", null, GUWH.formatDate(new Date(data.copiedFrom + "T00:00:00"))),
            ". Same rows, times and matchups as last week; referees start empty."
          ),
          h(Button, {
            size: "sm",
            variant: "ghost",
            onClick: () => { if (window.confirm("Clear every row and start this week's timetable from scratch?")) call({ action: "clear_all_rows" }); },
          }, "Clear and start fresh")
        ),

      h(ValidationSummary, { validation: data.validation, onJump: jumpToRow }),

      h(AvailableTeamsPanel, { teams: data.teams, setDrag }),

      h(
        "form",
        { onSubmit: addRow, className: "flex flex-wrap gap-3 items-end mb-8 rounded-2xl bg-white ring-1 ring-black/5 p-5" },
        h(
          FormField,
          { label: "Row type" },
          h(
            "select",
            { className: inputCls + " !w-44", value: addForm.rowType, onChange: (e) => onRowTypeChange(e.target.value) },
            (data.rowTypes || []).map((rt) => h("option", { key: rt.value, value: rt.value }, rt.label))
          )
        ),
        h(
          FormField,
          { label: addForm.rowType === "custom" ? "Label (required)" : "Label" },
          h("input", {
            className: inputCls + " !w-40",
            value: addForm.label,
            onChange: (e) => setAddForm((f) => Object.assign({}, f, { label: e.target.value, labelTouched: true })),
            placeholder: ROW_TYPE_DEFAULT_LABEL[addForm.rowType] || "e.g. BBQ at the Bay",
          })
        ),
        h(FormField, { label: "Start time" }, h("input", { type: "time", className: inputCls + " !w-36", value: addForm.time, onChange: (e) => setAddForm((f) => Object.assign({}, f, { time: e.target.value, timeTouched: true })) })),
        h(FormField, { label: "Minutes" }, h("input", { type: "number", min: "0", className: inputCls + " !w-24", value: addForm.durationMin, onChange: (e) => setAddForm((f) => Object.assign({}, f, { durationMin: e.target.value })) })),
        addForm.rowType === "game" &&
          h(
            FormField,
            { label: "Pool" },
            h(
              "select",
              { className: inputCls + " !w-48", value: addForm.pools, onChange: (e) => setAddForm((f) => Object.assign({}, f, { pools: e.target.value })) },
              h("option", { value: "Pool A" }, "Pool A"),
              h("option", { value: "Pool B" }, "Pool B"),
              h("option", { value: "both" }, "Both pools (two games)")
            )
          ),
        h(FormField, { label: "Notes" }, h("input", { className: inputCls + " !w-40", value: addForm.notes, onChange: (e) => setAddForm((f) => Object.assign({}, f, { notes: e.target.value })), placeholder: "Optional" })),
        h(Button, { type: "submit" }, h(Icon, { name: "plus", size: 16 }), "Add row")
      ),

      data.rows.length === 0
        ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "No rows in the timetable yet — add one above.")
        : h(
            "div",
            { className: "flex flex-col gap-4" },
            data.rows.map((row) =>
              h(RowCard, {
                key: row.id + ":" + row.updatedAt,
                row,
                teams: data.teams,
                drag, setDrag, dragOverKey, setDragOverKey, draggingRowId, setDraggingRowId,
                onRowDrop: handleRowDrop,
                onUpdateRow: updateRow,
                onDuplicate: duplicateRow,
                onRemoveOrArchive: removeOrArchive,
                onClearTeams: clearTeams,
                onAssignTeam: assignTeam,
                onSwapOrMove: swapOrMove,
                onAssignRef: assignRef,
                onUnassignRef: unassignRef,
                onSetGameCount: setGameCount,
                rowErrors: errorsByRow[row.id] || [],
                registerRef: (el) => {
                  rowRefs.current[row.id] = el;
                  if (el) el.style.outline = highlightRowId === row.id ? "3px solid var(--accent)" : "";
                },
              })
            )
          ),

      data.archivedRows && data.archivedRows.length > 0 &&
        h(
          "div",
          { className: "mt-8" },
          h(
            "button",
            { type: "button", className: "text-xs font-bold uppercase tracking-wide text-[var(--ink-soft)] underline", onClick: () => setShowArchived((v) => !v) },
            showArchived ? "Hide archived rows" : "Show archived rows (" + data.archivedRows.length + ")"
          ),
          showArchived &&
            h(
              "div",
              { className: "flex flex-col gap-2 mt-3" },
              data.archivedRows.map((row) =>
                h(
                  "div",
                  { key: row.id, className: "rounded-xl bg-black/5 px-4 py-2.5 flex items-center justify-between gap-3" },
                  h("span", { className: "text-sm text-[var(--ink-soft)]" }, row.label + " (" + row.rowTypeLabel + ")"),
                  h(Button, { size: "sm", variant: "ghost", onClick: () => unarchiveRow(row) }, "Restore")
                )
              )
            )
        )
    );
  }

  // ---------------------------------------------------------------- Scores
  // Entered by the Game Coordinator after the games are done — not live
  // during play, not self-service for referees (Cheongy's call). Final
  // score per pool game plus, optionally, how many goals each rostered
  // player scored in it. Season/career totals are just SUM(goals) — see
  // game_goals in the DB and the same total surfaced on each member's own
  // Profile page.
  // Line-ups (3 Nov 2026): each side starts as that team's players from the
  // Teams tab. "Add or move a player" puts anyone who was there that night
  // on this side for this game only (e.g. swapping to even up a one-sided
  // game); they're marked "swapped in", and Undo puts them back.
  function ScoreCard({ pg, rowLabel, onSave, nightPlayers, onLineup, onScoreboard }) {
    const [blackScore, setBlackScore] = React.useState(pg.blackScore == null ? "" : String(pg.blackScore));
    const [whiteScore, setWhiteScore] = React.useState(pg.whiteScore == null ? "" : String(pg.whiteScore));
    const [goals, setGoals] = React.useState(() => {
      const g = {};
      (pg.black ? pg.black.players : []).concat(pg.white ? pg.white.players : []).forEach((p) => { g[p.id] = p.goals || 0; });
      return g;
    });
    // After a line-up change, pick up anyone newly on the sheet without
    // losing goals typed in but not saved yet.
    React.useEffect(() => {
      setGoals((g) => {
        const next = Object.assign({}, g);
        (pg.black ? pg.black.players : []).concat(pg.white ? pg.white.players : []).forEach((p) => { if (!(p.id in next)) next[p.id] = p.goals || 0; });
        return next;
      });
    }, [pg]);
    const [saving, setSaving] = React.useState(false);
    const [saved, setSaved] = React.useState(false);
    const [moving, setMoving] = React.useState(false);

    async function lineup(action, memberId, teamId) {
      setMoving(true);
      await onLineup({ action, poolGameId: pg.id, memberId, teamId });
      setMoving(false);
    }

    async function save() {
      setSaving(true);
      setSaved(false);
      await onSave(pg.id, blackScore === "" ? null : blackScore, whiteScore === "" ? null : whiteScore, goals);
      setSaving(false);
      setSaved(true);
    }

    function TeamGoalsColumn({ team }) {
      if (!team) return h("div", { className: "text-sm text-[var(--ink-soft)]" }, "No team assigned");
      return h(
        "div",
        { className: "flex flex-col gap-1.5" },
        team.players.length === 0 && h("p", { className: "text-xs text-[var(--ink-soft)]" }, "No players assigned"),
        team.players.map((p) =>
          h(
            "div",
            { key: p.id, className: "flex items-center justify-between gap-2" },
            h(
              "span",
              { className: "text-sm text-[var(--ink)] flex items-center gap-2 flex-wrap" },
              GUWH.displayName(p),
              p.swapped && h(Pill, { tone: "accent", className: "!py-0 !px-1.5 !text-[10px]" }, "Swapped in"),
              p.swapped && h("button", { type: "button", className: "text-[11px] text-[var(--ink-soft)] underline disabled:opacity-40", disabled: moving, onClick: () => lineup("lineup_remove", p.id) }, "Undo")
            ),
            h("input", {
              type: "number", min: 0, className: inputCls + " !w-16 !py-1 text-center",
              value: goals[p.id] || 0,
              onChange: (e) => setGoals((g) => Object.assign({}, g, { [p.id]: Number(e.target.value) })),
            })
          )
        ),
        h(
          "select",
          {
            className: inputCls + " !py-1 !text-xs mt-1",
            value: "",
            disabled: moving,
            onChange: (e) => { if (e.target.value) lineup("lineup_add", e.target.value, team.id); },
          },
          h("option", { value: "" }, moving ? "Saving…" : "+ Add or move a player…"),
          (nightPlayers || [])
            .filter((n) => !team.players.some((p) => p.id === n.id))
            .map((n) => h("option", { key: n.id, value: n.id }, GUWH.displayName(n) + (n.teams && n.teams.length ? " (" + n.teams.join(", ") + ")" : "")))
        )
      );
    }

    return h(
      "div",
      { className: "rounded-2xl border-2 border-black/5 p-4 sm:p-5 flex flex-col gap-4" },
      h("p", { className: "text-xs font-bold uppercase tracking-wide text-[var(--ink-soft)]" }, rowLabel + " · " + pg.pool),
      h(
        "div",
        { className: "grid sm:grid-cols-2 gap-4" },
        h(
          "div",
          null,
          h("div", { className: "flex items-center justify-between mb-2" },
            h("p", { className: "text-sm font-bold text-[var(--ink)]" }, pg.white ? pg.white.name : "White"),
            h("input", { type: "number", min: 0, className: inputCls + " !w-16 !py-1 text-center", value: whiteScore, onChange: (e) => setWhiteScore(e.target.value) })
          ),
          h(TeamGoalsColumn, { team: pg.white })
        ),
        h(
          "div",
          null,
          h("div", { className: "flex items-center justify-between mb-2" },
            h("p", { className: "text-sm font-bold text-[var(--ink)]" }, pg.black ? pg.black.name : "Black"),
            h("input", { type: "number", min: 0, className: inputCls + " !w-16 !py-1 text-center", value: blackScore, onChange: (e) => setBlackScore(e.target.value) })
          ),
          h(TeamGoalsColumn, { team: pg.black })
        )
      ),
      h(
        "div",
        { className: "flex items-center gap-3" },
        h(Button, { size: "sm", onClick: save, disabled: saving }, saving ? "Saving…" : "Save score"),
        onScoreboard && h(Button, { size: "sm", variant: "ghost", onClick: onScoreboard }, "Scoreboard"),
        saved && h("span", { className: "text-xs text-[var(--good-dark)]" }, "Saved.")
      )
    );
  }


  // ------------------------------------------------------------ Scoreboard
  // Full-screen live scoreboard (3 Nov 2026, Liam): a tablet at the pool,
  // turned landscape and facing the players. White's score on the left in
  // a white box, Black's on the right in a black box, and a big countdown
  // to the end of the game from the timetable, with an alarm at zero so
  // the scorekeeper knows time's up. The scorekeeper taps + / − and each
  // change is saved as that game's score (goals per player are still
  // entered on the score sheet afterwards).
  //
  // The timetable is the default, but games run late: "Start full game"
  // restarts the clock from the game's full length, and −1 / +1 nudge it.
  function gameClockMs(sessionDate, min) {
    const [y, mo, d] = sessionDate.split("-").map(Number);
    return new Date(y, mo - 1, d, 18, 0, 0).getTime() + min * 60000;
  }
  function fmtCountdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60), s = total % 60;
    return m + ":" + String(s).padStart(2, "0");
  }
  // Buzzer sounds (6 Nov 2026, Liam). Two tones:
  //   standard - the deep, harsh buzz from 3 Nov ("as loud as possible"),
  //              for the device's own speaker;
  //   pool     - a higher, harsher buzz (around 700-1050 Hz) for an
  //              underwater pool speaker, which can't reproduce the deep one
  //              well and which carries better underwater.
  // And three patterns, so two games at once can be told apart by ear at a
  // similar pitch: fast pulses, slow pulses, or one steady tone. "Auto"
  // gives Pool A fast pulses and Pool B slow ones. All square/sawtooth
  // waves, slightly detuned, through a compressor at full scale, so the
  // loudness is down to the device (or amplifier) volume.
  const BUZZ_TONES = {
    standard: [["square", 220], ["sawtooth", 223], ["square", 110]],
    pool: [["square", 700], ["sawtooth", 706], ["square", 1050]],
  };
  const BUZZ_PATTERNS = {
    fast: { on: 0.12, off: 0.08, min: 0.6 },
    slow: { on: 0.45, off: 0.35, min: 1.6 },
    steady: { on: 30, off: 0, min: 0.5 },
  };
  function buzzPattern(choice, pool) {
    if (choice === "fast" || choice === "slow" || choice === "steady") return choice;
    return pool === "Pool B" ? "slow" : "fast";
  }
  // Starts a buzz; returns stop(), which lets it run at least one full
  // pattern so a quick tap is still a recognisable signal.
  function startBuzz(ctx, toneName, patternName) {
    if (!ctx) return () => {};
    try {
      if (ctx.state === "suspended") ctx.resume();
      const tone = BUZZ_TONES[toneName] || BUZZ_TONES.standard;
      const p = BUZZ_PATTERNS[patternName] || BUZZ_PATTERNS.fast;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 0;
      comp.ratio.value = 20;
      comp.attack.value = 0.001;
      comp.release.value = 0.05;
      const env = ctx.createGain();
      env.connect(comp);
      comp.connect(ctx.destination);
      const t0 = ctx.currentTime + 0.03;
      const LIMIT = 30; // seconds: a stuck button can't buzz forever
      env.gain.setValueAtTime(0.0001, t0);
      for (let at = t0; at < t0 + LIMIT; at += p.on + p.off) {
        env.gain.setValueAtTime(0.0001, at);
        env.gain.exponentialRampToValueAtTime(1, at + 0.008);
        env.gain.setValueAtTime(1, at + p.on - 0.01);
        env.gain.exponentialRampToValueAtTime(0.0001, at + p.on);
        if (!p.off) break;
      }
      const oscs = tone.map(([type, freq]) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = freq;
        o.connect(env);
        o.start(t0);
        o.stop(t0 + LIMIT);
        return o;
      });
      let stopped = false;
      return function stop() {
        if (stopped) return;
        stopped = true;
        // Finish the current pulse, and at least one full pattern.
        let end = Math.max(ctx.currentTime, t0 + p.min);
        if (p.off) { const cycle = p.on + p.off; end = t0 + Math.ceil((end - t0) / cycle) * cycle - p.off; }
        try {
          env.gain.cancelScheduledValues(end);
          env.gain.setValueAtTime(0.0001, end + 0.01);
          oscs.forEach((o) => o.stop(end + 0.03));
        } catch (e) {}
      };
    } catch (e) {
      return () => {};
    }
  }
  // End of game: about three seconds of the chosen sound.
  function playAlarm(ctx, toneName, patternName) {
    const stop = startBuzz(ctx, toneName, patternName);
    setTimeout(stop, 3000);
  }

  // Live (3 Nov 2026): every device with this open polls the game's score
  // every few seconds, and + / − are applied on the server as "one more" or
  // "one fewer", so a coordinator's phone and the pool-side tablet show the
  // same score. With "Ask who scored" on, + asks which player scored (or
  // "No scorer") and credits them a goal at the same time.
  const LIVE_POLL_MS = 4000;
  function readPref(key, fallback) { try { const v = localStorage.getItem(key); return v == null ? fallback : v === "1"; } catch (e) { return fallback; } }
  function writePref(key, on) { try { localStorage.setItem(key, on ? "1" : "0"); } catch (e) {} }
  function readChoice(key, fallback, allowed) { try { const v = localStorage.getItem(key); return allowed.indexOf(v) >= 0 ? v : fallback; } catch (e) { return fallback; } }
  function writeChoice(key, v) { try { localStorage.setItem(key, v); } catch (e) {} }

  // games: one pool's games only (10 Nov 2026), so the arrows and the
  // move to the next game keep a screen on its own pool all night.
  // showPool: the night uses both pools, so the pool is shown big.
  function Scoreboard({ games, startIndex, sessionDate, onClose, showPool }) {
    const [idx, setIdx] = React.useState(startIndex || 0);
    const g = games[idx];
    const pg = g.pg;
    const [live, setLive] = React.useState({ whiteScore: pg.whiteScore || 0, blackScore: pg.blackScore || 0, goals: {} });
    // How far this device's clock is from the server's, so every device
    // counts down to the same moment.
    const skew = React.useRef(0);
    const [now, setNow] = React.useState(Date.now());
    // ms, when "Start full game" or ± was used. Shared (3 Nov 2026): saved
    // on the server and picked up by every device showing this game.
    const [manualEnd, setManualEnd] = React.useState(null);
    const clockPending = React.useRef(0);
    const manualEndRef = React.useRef(null);
    manualEndRef.current = manualEnd;
    const [alarmOn, setAlarmOn] = React.useState(false);
    const [swapped, setSwapped] = React.useState(() => readPref("guwh.scoreboard.swapped", false));
    const [askScorer, setAskScorer] = React.useState(() => readPref("guwh.scoreboard.askScorer", true));
    // Buzzer sound (6 Nov 2026), remembered per device: tone for the
    // device's own speaker or an underwater pool speaker, and the pattern
    // that tells two games apart.
    const [tone, setTone] = React.useState(() => readChoice("guwh.scoreboard.tone", "standard", ["standard", "pool"]));
    const [pattern, setPattern] = React.useState(() => readChoice("guwh.scoreboard.pattern", "auto", ["auto", "fast", "slow", "steady"]));
    const [soundOpen, setSoundOpen] = React.useState(false);
    const buzzing = React.useRef(null); // stop() of the buzz the Buzzer button is holding
    const [held, setHeld] = React.useState(false);
    // Scoreboard only (3 Nov 2026, Liam): for the device the players see.
    // Just the clock and each team's score, no buttons; scores come from
    // whichever device the scorekeeper is using. Remembered per device.
    const [displayOnly, setDisplayOnly] = React.useState(() => readPref("guwh.scoreboard.displayOnly", false));
    const [picker, setPicker] = React.useState(null); // { side, delta } while choosing who scored
    const [problem, setProblem] = React.useState(null);
    const audio = React.useRef(null);
    const rootRef = React.useRef(null);
    const prevLeft = React.useRef(null);
    const pending = React.useRef(0); // goal requests in flight; polling waits for them

    // Full screen, landscape, screen kept awake, sound unlocked (opening
    // this is a tap, which is what browsers need before they'll play audio).
    React.useEffect(() => {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audio.current = new AC();
      let lock = null;
      const el = rootRef.current;
      try { if (el && el.requestFullscreen) el.requestFullscreen().then(() => { try { screen.orientation.lock("landscape").catch(() => {}); } catch (e) {} }).catch(() => {}); } catch (e) {}
      try { if (navigator.wakeLock) navigator.wakeLock.request("screen").then((l) => { lock = l; }).catch(() => {}); } catch (e) {}
      const tick = setInterval(() => setNow(Date.now() + skew.current), 250);
      return () => {
        clearInterval(tick);
        try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
        try { if (lock) lock.release(); } catch (e) {}
        try { if (audio.current) audio.current.close(); } catch (e) {}
      };
    }, []);

    // Poll this game's score so other devices' changes show up here.
    React.useEffect(() => {
      let stopped = false;
      async function poll() {
        if (stopped || pending.current > 0 || document.visibilityState === "hidden") return;
        try {
          const r = await GUWH.Identity.authFetch("/api/coordinator/scores?live=" + pg.id);
          const d = await r.json();
          if (!stopped && d.ok && pending.current === 0) { setLive(d.live); setProblem(null); }
          if (!stopped && d.ok) takeClock(d.live);
        } catch (e) {
          if (!stopped) setProblem("Can't reach the server - scores may be out of date.");
        }
      }
      poll();
      const timer = setInterval(poll, LIVE_POLL_MS);
      return () => { stopped = true; clearInterval(timer); };
    }, [pg.id]);

    // A different game: its timetable clock, alarm reset.
    React.useEffect(() => {
      setLive({ whiteScore: pg.whiteScore || 0, blackScore: pg.blackScore || 0, goals: {} });
      setManualEnd(null);
      setAlarmOn(false);
      setPicker(null);
      prevLeft.current = null;
      // eslint-disable-next-line
    }, [idx]);

    const hasTimes = g.startMin != null && g.durationMin != null;
    const lengthMs = (g.durationMin || 0) * 60000;
    const start = hasTimes ? gameClockMs(sessionDate, g.startMin) : null;
    const end = manualEnd != null ? manualEnd : hasTimes ? start + lengthMs : null;
    const notStarted = manualEnd == null && start != null && now < start;
    const left = end == null ? null : end - now;
    const finished = left != null && left <= 0;
    // More than an hour away (e.g. opened the day before): show the game's
    // length and when it starts, not a countdown of hundreds of minutes.
    const farAway = notStarted && start - now > 60 * 60000;

    // Alarm once, when the clock reaches zero while this screen is open.
    React.useEffect(() => {
      if (left == null) return;
      if (prevLeft.current != null && prevLeft.current > 0 && left <= 0) {
        setAlarmOn(true);
        playAlarm(audio.current, tone, buzzPattern(pattern, pg.pool));
      }
      prevLeft.current = left;
    }, [left]);
    // The flashing stops by itself after 30 seconds (5 Nov 2026), leaving
    // the final score and a red 0:00 until the next game takes over.
    React.useEffect(() => {
      if (!alarmOn) return;
      const t = setTimeout(() => setAlarmOn(false), 30000);
      return () => clearTimeout(t);
    }, [alarmOn]);

    // Next game by itself (5 Nov 2026, Liam: the poolside screen sat on a
    // flashing 0:00 until someone exited and reopened it). When a game's
    // start time comes round, the board moves to it, so the poolside
    // screen runs the whole night untouched. It follows its own pool: with
    // Pool A and Pool B playing at once, a screen showing Pool B stays on
    // Pool B. It only moves when a start time is reached, so going back to
    // fix an earlier game isn't undone straight away.
    const pool = pg.pool;
    let scheduled = -1;
    games.forEach((x, i) => {
      if (x.pg.pool === pool && x.startMin != null && gameClockMs(sessionDate, x.startMin) <= now) scheduled = i;
    });
    const lastScheduled = React.useRef({ pool, idx: scheduled });
    React.useEffect(() => {
      const prev = lastScheduled.current;
      lastScheduled.current = { pool, idx: scheduled };
      if (prev.pool === pool && scheduled !== prev.idx && scheduled >= 0 && scheduled !== idx) setIdx(scheduled);
      // eslint-disable-next-line
    }, [scheduled, pool]);

    async function sendGoal(side, delta, memberId) {
      setPicker(null);
      // Show it straight away; the server's answer then replaces it.
      setLive((l) => {
        const next = { whiteScore: l.whiteScore || 0, blackScore: l.blackScore || 0, goals: Object.assign({}, l.goals) };
        if (side === "white") next.whiteScore = Math.max(0, next.whiteScore + delta);
        else next.blackScore = Math.max(0, next.blackScore + delta);
        if (memberId) next.goals[memberId] = Math.max(0, (next.goals[memberId] || 0) + delta);
        return next;
      });
      pending.current += 1;
      try {
        const r = await GUWH.Identity.authFetch("/api/coordinator/scores", {
          method: "POST",
          body: JSON.stringify({ sessionDate, action: "goal", poolGameId: pg.id, side, delta, memberId: memberId || null }),
        });
        const d = await r.json();
        if (d.ok) { setProblem(null); if (pending.current === 1) setLive(d.live); }
        else setProblem(d.error || "That goal didn't save.");
      } catch (e) {
        setProblem("That goal didn't save - check the connection.");
      } finally {
        pending.current -= 1;
      }
    }
    function changeScore(side, delta) {
      const team = pg[side];
      const players = team ? team.players : [];
      const choices = delta > 0 ? players : players.filter((p) => (live.goals || {})[p.id] > 0);
      if (askScorer && choices.length) setPicker({ side, delta });
      else sendGoal(side, delta, null);
    }
    // The clock from the server: another device may have started the game
    // early or changed its time. Ignored while this device's own change is
    // still on its way.
    function takeClock(l) {
      if (!l || clockPending.current > 0) return;
      if (l.serverNow) skew.current = l.serverNow - Date.now();
      const next = l.clockEnd == null ? null : l.clockEnd;
      if (next === manualEndRef.current) return;
      setAlarmOn(false);
      prevLeft.current = null;
      setManualEnd(next);
    }
    async function setClock(endAt) {
      setAlarmOn(false);
      setManualEnd(endAt);
      prevLeft.current = null;
      clockPending.current += 1;
      try {
        const r = await GUWH.Identity.authFetch("/api/coordinator/scores", {
          method: "POST",
          body: JSON.stringify({ sessionDate, action: "clock", poolGameId: pg.id, endAt }),
        });
        const d = await r.json();
        if (!d.ok) setProblem(d.error || "The clock change didn't save - other screens won't show it.");
      } catch (e) {
        setProblem("The clock change didn't save - other screens won't show it.");
      } finally {
        clockPending.current -= 1;
      }
    }
    function nudge(min) {
      setClock((end != null && !notStarted ? end : now + lengthMs) + min * 60000);
    }
    function startFull() {
      setClock(now + (lengthMs || 18 * 60000));
    }
    function go(step) { setIdx((i) => Math.min(games.length - 1, Math.max(0, i + step))); }
    const nextGame = games[idx + 1] || null;
    const poolBadge = { padding: "0.25em 0.7em", borderRadius: 10, background: pg.pool === "Pool B" ? "#f0b429" : "#5aa9ff", color: "#000", fontWeight: 900, fontSize: "max(16px, 3.2vh)", letterSpacing: "0.06em" };
    function toggle(key, value, set) { set(value); writePref(key, value); }

    const small = { background: "rgba(255,255,255,0.12)", color: "#fff", border: "none", borderRadius: 10, padding: "0.5em 0.9em", fontSize: "max(13px, 2.1vh)", fontWeight: 700, cursor: "pointer" };
    const big = (dark) => ({ width: "11vh", height: "11vh", minWidth: 56, minHeight: 56, borderRadius: "50%", border: dark ? "3px solid #fff" : "3px solid #000", background: "transparent", color: dark ? "#fff" : "#000", fontSize: "7vh", fontWeight: 800, lineHeight: 1, cursor: "pointer" });
    function scorers(team) {
      const goals = live.goals || {};
      return (team ? team.players : []).filter((p) => goals[p.id] > 0).map((p) => GUWH.displayName(p) + (goals[p.id] > 1 ? " " + goals[p.id] : "")).join(" · ");
    }
    function side(which) {
      const dark = which === "black";
      const team = pg[which];
      const score = which === "white" ? live.whiteScore || 0 : live.blackScore || 0;
      const who = scorers(team);
      return h(
        "div",
        { key: which, style: { flex: 1, background: dark ? "#000" : "#fff", color: dark ? "#fff" : "#000", border: "4px solid #fff", borderRadius: 24, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "space-between", padding: "2vh 2vw", minWidth: 0 } },
        h("div", { style: { flexShrink: 0, fontSize: "min(6vh, 5vw)", fontWeight: 800, textAlign: "center", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: "100%" } }, team ? team.name : dark ? "Black" : "White"),
        h(
          "div",
          { className: "guwh-score-area", style: { flex: 1, minHeight: 0, width: "100%", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" } },
          h("div", { className: "guwh-score", style: { fontSize: "min(24vh, 26vw)", fontWeight: 800, lineHeight: 1, fontVariantNumeric: "tabular-nums" } }, score)
        ),
        !displayOnly && h("div", { style: { flexShrink: 0, fontSize: "min(2.6vh, 2.4vw)", fontWeight: 600, opacity: 0.75, minHeight: "1.3em", textAlign: "center", maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } }, who),
        !displayOnly && h(
          "div",
          { style: { display: "flex", gap: "4vw", flexShrink: 0 } },
          h("button", { type: "button", "aria-label": "Take a goal off " + (dark ? "Black" : "White"), style: big(dark), onClick: () => changeScore(which, -1) }, "−"),
          h("button", { type: "button", "aria-label": "Goal to " + (dark ? "Black" : "White"), style: big(dark), onClick: () => changeScore(which, 1) }, "+")
        )
      );
    }

    // Who scored? A big tap target per player, plus "No scorer".
    // Hold to buzz (6 Nov 2026): sounds while held, so the ref controls how
    // long each blast is; a quick tap still gives one full pattern.
    function buzzDown(ev) {
      if (ev && ev.preventDefault) ev.preventDefault();
      if (buzzing.current) return;
      buzzing.current = startBuzz(audio.current, tone, buzzPattern(pattern, pg.pool));
      setHeld(true);
    }
    function buzzUp() {
      if (buzzing.current) { buzzing.current(); buzzing.current = null; }
      setHeld(false);
    }
    const patternName = { fast: "Fast pulses", slow: "Slow pulses", steady: "Steady" };

    function soundPanel() {
      if (!soundOpen) return null;
      const opt = (active) => Object.assign({}, small, { padding: "0.8em 1.1em", background: active ? "#fff" : "rgba(255,255,255,0.12)", color: active ? "#000" : "#fff" });
      const pick = (key, v, set) => { set(v); writeChoice(key, v); };
      return h(
        "div",
        { style: { position: "absolute", inset: 0, background: "rgba(10,15,22,0.95)", display: "flex", flexDirection: "column", padding: "3vh 3vw", gap: "2.2vh", zIndex: 2, overflowY: "auto" } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 } },
          h("div", { style: { fontSize: "max(18px, 4vh)", fontWeight: 800 } }, "Buzzer sound"),
          h("button", { type: "button", style: small, onClick: () => setSoundOpen(false) }, "Done")
        ),
        h("div", { style: { fontWeight: 700, opacity: 0.8 } }, "Playing through"),
        h("div", { style: { display: "flex", gap: 10, flexWrap: "wrap" } },
          h("button", { type: "button", style: opt(tone === "standard"), onClick: () => pick("guwh.scoreboard.tone", "standard", setTone) }, "This device's speaker (deep)"),
          h("button", { type: "button", style: opt(tone === "pool"), onClick: () => pick("guwh.scoreboard.tone", "pool", setTone) }, "Underwater pool speaker (higher)")
        ),
        h("div", { style: { fontWeight: 700, opacity: 0.8 } }, "Pattern - give each game at once its own"),
        h("div", { style: { display: "flex", gap: 10, flexWrap: "wrap" } },
          h("button", { type: "button", style: opt(pattern === "auto"), onClick: () => pick("guwh.scoreboard.pattern", "auto", setPattern) }, "Auto: Pool A fast, Pool B slow"),
          ["fast", "slow", "steady"].map((k) => h("button", { key: k, type: "button", style: opt(pattern === k), onClick: () => pick("guwh.scoreboard.pattern", k, setPattern) }, patternName[k]))
        ),
        h("div", { style: { opacity: 0.75, fontSize: "max(13px, 2vh)" } },
          "This game (" + (g.label || pg.pool) + ") buzzes with " + patternName[buzzPattern(pattern, pg.pool)].toLowerCase() + ". The Buzzer sounds for as long as it's held; a tap gives one short burst. Try it:"),
        h("div", null,
          h("button", { type: "button", style: Object.assign({}, opt(held), { background: held ? "#ff5a4e" : "#d62828", color: "#fff", touchAction: "none" }), onPointerDown: buzzDown, onPointerUp: buzzUp, onPointerLeave: buzzUp, onPointerCancel: buzzUp, onContextMenu: (e) => e.preventDefault() }, "Hold to test")
        )
      );
    }

    function pickerPanel() {
      if (!picker) return null;
      const team = pg[picker.side];
      const goals = live.goals || {};
      const players = (team ? team.players : []).filter((p) => picker.delta > 0 || goals[p.id] > 0);
      const btn = { background: "#fff", color: "#000", border: "none", borderRadius: 14, padding: "1.2em 1em", fontSize: "max(16px, 2.8vh)", fontWeight: 800, cursor: "pointer", textAlign: "center" };
      return h(
        "div",
        { style: { position: "absolute", inset: 0, background: "rgba(10,15,22,0.92)", display: "flex", flexDirection: "column", padding: "3vh 3vw", gap: "2vh", zIndex: 2 } },
        h("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 } },
          h("div", { style: { fontSize: "max(18px, 4vh)", fontWeight: 800 } }, (picker.delta > 0 ? "Who scored for " : "Take a goal off which player? ") + (picker.delta > 0 ? (team ? team.name : picker.side) + "?" : "")),
          h("button", { type: "button", style: small, onClick: () => setPicker(null) }, "Cancel")
        ),
        h(
          "div",
          { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(220px, 40vw), 1fr))", gap: "1.5vh", overflowY: "auto" } },
          players.map((p) => h("button", { key: p.id, type: "button", style: btn, onClick: () => sendGoal(picker.side, picker.delta, p.id) }, GUWH.displayName(p) + (goals[p.id] ? "  (" + goals[p.id] + ")" : ""))),
          h("button", { type: "button", style: Object.assign({}, btn, { background: "rgba(255,255,255,0.18)", color: "#fff" }), onClick: () => sendGoal(picker.side, picker.delta, null) }, picker.delta > 0 ? "No scorer" : "Just the score")
        )
      );
    }

    const order = swapped ? ["black", "white"] : ["white", "black"];
    return h(
      "div",
      { ref: rootRef, style: { position: "fixed", inset: 0, zIndex: 1000, background: "#1d2733", color: "#fff", display: "flex", flexDirection: "column", padding: "2vh 2vw", gap: "1.5vh", userSelect: "none", fontFamily: "inherit" } },
      // Scoreboard only: a faint corner button is the only way back.
      // Which pool this screen is (10 Nov 2026), when both are in use.
      showPool && displayOnly && h("div", { style: Object.assign({ position: "absolute", top: "1.5vh", left: "1.5vw", zIndex: 1 }, poolBadge) }, pg.pool.toUpperCase()),
      displayOnly && h("button", { type: "button", "aria-label": "Show the scoreboard controls", style: Object.assign({}, small, { position: "absolute", top: "1.5vh", right: "1.5vw", zIndex: 1, opacity: 0.35 }), onClick: () => toggle("guwh.scoreboard.displayOnly", false, setDisplayOnly) }, "Controls"),
      !displayOnly && h(
        "div",
        { style: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" } },
        h("div", { style: { display: "flex", gap: 8, alignItems: "center" } },
          showPool && h("span", { style: poolBadge }, pg.pool.toUpperCase()),
          h("button", { type: "button", style: small, disabled: idx === 0, onClick: () => go(-1) }, "‹"),
          h("span", { style: { fontSize: "max(14px, 2.6vh)", fontWeight: 700, opacity: 0.85 } }, g.label + (games.length > 1 ? "  (" + (idx + 1) + " of " + games.length + ")" : "")),
          h("button", { type: "button", style: small, disabled: idx === games.length - 1, onClick: () => go(1) }, "›")
        ),
        h("div", { style: { display: "flex", gap: 8, flexWrap: "wrap" } },
          h("button", { type: "button", style: small, onClick: () => nudge(-1) }, "−1 min"),
          h("button", { type: "button", style: small, onClick: () => nudge(1) }, "+1 min"),
          h("button", { type: "button", style: small, onClick: startFull }, "Start full game"),
          manualEnd != null && hasTimes && h("button", { type: "button", style: small, onClick: () => setClock(null) }, "Back to timetable"),
          h("button", { type: "button", style: small, onClick: () => toggle("guwh.scoreboard.swapped", !swapped, setSwapped) }, "⇄ Swap sides"),
          h("button", { type: "button", style: small, onClick: () => toggle("guwh.scoreboard.askScorer", !askScorer, setAskScorer) }, "Ask who scored: " + (askScorer ? "On" : "Off")),
          h("button", { type: "button", style: small, onClick: () => setSoundOpen(true) }, "Sound"),
          h("button", { type: "button", style: small, onClick: () => toggle("guwh.scoreboard.displayOnly", true, setDisplayOnly) }, "Scoreboard only"),
          h("button", { type: "button", style: small, onClick: onClose }, "Exit")
        )
      ),
      problem && !displayOnly && h("div", { style: { textAlign: "center", color: "#ffb4ad", fontWeight: 700, fontSize: "max(13px, 2vh)" } }, problem),
      h(
        "div",
        { style: { textAlign: "center", lineHeight: 1, cursor: alarmOn ? "pointer" : "default" }, onClick: () => setAlarmOn(false) },
        notStarted && h("div", { style: { fontSize: "3vh", fontWeight: 700, opacity: 0.7, marginBottom: "0.5vh" } }, farAway ? "Starts " + new Date(start).toLocaleString("en-AU", { weekday: "short", hour: "numeric", minute: "2-digit" }) : "Starts in"),
        h(
          "div",
          { style: { fontSize: displayOnly ? "26vh" : "20vh", fontWeight: 800, fontVariantNumeric: "tabular-nums", color: finished ? "#ff5a4e" : "#fff", animation: alarmOn ? "guwhFlash 0.8s steps(2) infinite" : "none" } },
          left == null ? "--:--" : farAway ? fmtCountdown(lengthMs) : fmtCountdown(notStarted ? start - now : left)
        ),
        finished && h("div", { style: { fontSize: "3.5vh", fontWeight: 800, color: "#ff5a4e", marginTop: "0.5vh" } }, "TIME"),
        // What's next in this pool, once this game is over (on a night with
        // a gap, e.g. Pool B sitting out a one-game stretch).
        finished && !alarmOn && nextGame && h("div", { style: { fontSize: "3vh", fontWeight: 700, opacity: 0.8, marginTop: "1vh" } }, "Next" + (showPool ? " in " + pg.pool : "") + ": " + nextGame.label.replace(" · " + pg.pool, "") + (nextGame.startMin != null ? " at " + minToClock(nextGame.startMin) : "")),
        // The score fills its box's free height (container units), so it can
        // never run into the team name or the + / − buttons.
        h("style", null, "@keyframes guwhFlash { 50% { opacity: 0.25; } } @supports (font-size: 1cqh) { .guwh-score-area { container-type: size; } .guwh-score { font-size: min(95cqh, 60cqw) !important; } }")
      ),
      h(
        "div",
        { style: { flex: 1, display: "flex", gap: "2vw", minHeight: 0 } },
        side(order[0]),
        // Buzzer (3 Nov 2026, Liam): big, red and in the middle so the deck
        // ref can hit it for a foul. Plays on this device only.
        !displayOnly && h(
          "button",
          {
            type: "button",
            "aria-label": "Sound the buzzer",
            style: { flexShrink: 0, width: "13vw", minWidth: 90, alignSelf: "center", height: "min(60%, 34vh)", minHeight: 90, borderRadius: 24, border: "4px solid #fff", background: held ? "#ff5a4e" : "#d62828", color: "#fff", fontSize: "max(18px, min(4.5vh, 2.6vw))", fontWeight: 900, letterSpacing: "0.03em", cursor: "pointer", boxShadow: held ? "0 0 0 12px rgba(255,90,78,0.45)" : "0 0 0 6px rgba(214,40,40,0.35)", touchAction: "none", userSelect: "none", WebkitUserSelect: "none" },
            onPointerDown: buzzDown,
            onPointerUp: buzzUp,
            onPointerLeave: buzzUp,
            onPointerCancel: buzzUp,
            onContextMenu: (e) => e.preventDefault(),
            onKeyDown: (e) => { if ((e.key === "Enter" || e.key === " ") && !e.repeat) buzzDown(e); },
            onKeyUp: (e) => { if (e.key === "Enter" || e.key === " ") buzzUp(); },
          },
          "Buzzer"
        ),
        side(order[1])
      ),
      pickerPanel(),
      soundPanel()
    );
  }

  // Scores, week by week (2 Oct 2026): opens on the most recent week with
  // games (so the morning after, it's last night, not an empty next week),
  // and Prev/Next moves between weeks to enter or fix any week's scores.
  function ScoresTab() {
    const [data, setData] = React.useState(null);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState(null);
    const [board, setBoard] = React.useState(null); // { pool, idx } while the Scoreboard is open
    const [cardsVersion, setCardsVersion] = React.useState(0); // remounts the score sheets after the Scoreboard

    function load(date) {
      setLoading(true);
      setError(null);
      return GUWH.Identity.authFetch("/api/coordinator/scores" + (date ? "?date=" + encodeURIComponent(date) : ""))
        .then((r) => r.json())
        .then((d) => (d.ok ? setData(d) : setError(d.error || "Something went wrong")))
        .catch((e) => setError(String(e)))
        .finally(() => setLoading(false));
    }
    React.useEffect(() => { load(); }, []);

    async function saveScore(poolGameId, blackScore, whiteScore, goals) {
      const res = await GUWH.Identity.authFetch("/api/coordinator/scores", {
        method: "POST",
        body: JSON.stringify({ sessionDate: data.sessionDate, poolGameId, blackScore, whiteScore, goals }),
      });
      const d = await res.json();
      if (d.ok) { setData(d); coordChanged(); }
      else setError(d.error || "Something went wrong");
    }

    async function changeLineup(change) {
      setError(null);
      const res = await GUWH.Identity.authFetch("/api/coordinator/scores", {
        method: "POST",
        body: JSON.stringify(Object.assign({ sessionDate: data.sessionDate }, change)),
      });
      const d = await res.json();
      if (d.ok) setData(d);
      else setError(d.error || "Something went wrong");
    }

    if (!data) return loading ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Loading…") : error && h("p", { className: "text-sm text-[var(--bad)]" }, error);

    const allPoolGames = [];
    data.games.forEach((row) => row.poolGames.forEach((pg) => allPoolGames.push({ pg, rowLabel: row.label, startMin: row.startMin, durationMin: row.durationMin })));
    // A scoreboard per pool (10 Nov 2026, Liam): each one only has its own
    // pool's games. Two open buttons only when the night uses both pools.
    const nightPools = ["Pool A", "Pool B"].filter((p) => allPoolGames.some((x) => x.pg.pool === p));
    const boardGamesFor = (pool) => allPoolGames
      .filter((x) => x.pg.pool === pool)
      .map((x) => ({ pg: x.pg, startMin: x.startMin, durationMin: x.durationMin, label: x.rowLabel + " · " + x.pg.pool }));
    // Open on the game being played now (or the next one), else the first.
    function openBoard(pool, pgId) {
      const games = boardGamesFor(pool);
      let i = pgId != null ? games.findIndex((b) => b.pg.id === pgId) : -1;
      if (i < 0) {
        const nowMs = Date.now();
        i = games.findIndex((b) => b.startMin != null && b.durationMin != null && gameClockMs(data.sessionDate, b.startMin + b.durationMin) > nowMs);
        if (i < 0) i = 0;
      }
      setBoard({ pool, idx: i });
    }
    const boardGames = board ? boardGamesFor(board.pool) : [];
    if (board && boardGames.length) {
      return h(Scoreboard, { key: board.pool, games: boardGames, startIndex: Math.min(board.idx, boardGames.length - 1), sessionDate: data.sessionDate, showPool: nightPools.length > 1, onClose: () => { setBoard(null); load(data.sessionDate).then(() => setCardsVersion((v) => v + 1)); coordChanged(); } });
    }

    return h(
      "div",
      { className: "flex flex-col gap-8" },
      h("div", { className: "max-w-md" }, h(GUWH.UI.WeekSwitcher, { date: data.sessionDate, weeks: data.weeks, upcoming: data.upcoming, onChange: load })),
      allPoolGames.length > 0 &&
        h(
          "div",
          { className: "flex flex-wrap items-center gap-3" },
          nightPools.length > 1
            ? nightPools.map((pool) => h(Button, { key: pool, variant: "dark", onClick: () => openBoard(pool) }, "Open scoreboard: " + pool))
            : h(Button, { variant: "dark", onClick: () => openBoard(nightPools[0]) }, "Open scoreboard"),
          h("p", { className: "text-xs text-[var(--ink-soft)] max-w-md" }, "Full-screen live scores and countdown for a tablet facing the pool. Turn it landscape. Tap + and pick who scored; it saves as you go, and any phone with the scoreboard open shows the same score.")
        ),
      error && h("p", { className: "text-sm text-[var(--bad)]" }, error),
      loading
        ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Loading…")
        : allPoolGames.length === 0
        ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, data.sessionDate === data.upcoming ? "No games with teams assigned yet — set them up in the Teams and Timetable tabs first." : "No games were set up for this week.")
        : h(
            "div",
            { className: "flex flex-col gap-4" },
            allPoolGames.map(({ pg, rowLabel }) => h(ScoreCard, { key: pg.id + ":" + cardsVersion, pg, rowLabel, onSave: saveScore, nightPlayers: data.nightPlayers, onLineup: changeLineup, onScoreboard: () => openBoard(pg.pool, pg.id) }))
          ),
      h(
        "div",
        { className: "rounded-2xl bg-[var(--sand)] p-5 max-w-md" },
        h("h3", { className: "font-display font-bold text-[var(--ink)] mb-3" }, new Date(data.sessionDate + "T00:00:00").getFullYear() + " top scorers"),
        data.seasonLeaders.length === 0
          ? h("p", { className: "text-sm text-[var(--ink-soft)]" }, "No goals recorded yet this season.")
          : h(
              "div",
              { className: "flex flex-col gap-1.5" },
              data.seasonLeaders.map((l, i) =>
                h(
                  "div",
                  { key: l.memberId, className: "flex items-center justify-between text-sm" },
                  h("span", { className: "text-[var(--ink)]" }, i + 1 + ". " + l.name),
                  h("span", { className: "font-bold text-[var(--ink)]" }, l.totalGoals)
                )
              )
            )
      )
    );
  }

  // ---------------------------------------------------------------- Publish
  function PublishTab() {
    const [board, setBoard] = React.useState(null);
    const [validation, setValidation] = React.useState([]);
    const [mvp, setMvp] = React.useState(null);
    const [loading, setLoading] = React.useState(true);
    const [error, setError] = React.useState(null);

    function load() {
      setLoading(true);
      return Promise.all([
        GUWH.Identity.authFetch("/api/coordinator/teams").then((r) => r.json()),
        GUWH.Identity.authFetch("/api/coordinator/schedule").then((r) => r.json()),
        GUWH.Identity.authFetch("/api/mvp").then((r) => r.json()),
      ])
        .then(([teamsData, scheduleData, mvpData]) => {
          if (teamsData.ok) setBoard(teamsData);
          else setError(teamsData.error || "Something went wrong");
          if (scheduleData.ok) setValidation(scheduleData.validation || []);
          if (mvpData.ok) setMvp(mvpData);
        })
        .catch((e) => setError(String(e)))
        .finally(() => setLoading(false));
    }
    React.useEffect(() => { load(); }, []);

    async function togglePublish() {
      setError(null);
      const res = await GUWH.Identity.authFetch("/api/coordinator/teams", { method: "POST", body: JSON.stringify({ action: "publish", published: !board.published }) });
      const data = await res.json();
      if (data.ok) { setBoard(data); coordChanged(); }
      else {
        setError(data.error || "Something went wrong");
        if (data.validation) setValidation(data.validation);
      }
    }

    if (loading) return h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Loading…");
    if (!board) return error && h("p", { className: "text-sm text-[var(--bad)]" }, error);

    const blocked = !board.published && validation.length > 0;

    return h(
      React.Fragment,
      null,
      h(
      "div",
      { className: "rounded-2xl bg-[var(--navy)] text-white p-6 flex flex-col gap-4 max-w-md" },
      h("h3", { className: "font-display font-bold" }, "Ready to publish?"),
      error && h("p", { className: "text-sm text-[#ffb4a8]" }, error),
      board.confirmed.length === 0
        ? h("p", { className: "text-sm text-white/70" }, "Nobody's booked in yet.")
        : board.unassigned.length > 0
        ? h("p", { className: "text-sm text-[var(--warn-light,#f0c98a)]" }, board.unassigned.length + " confirmed player(s) still unassigned — check the Teams tab.")
        : h("p", { className: "text-sm text-white/70" }, "Every confirmed player is on a team."),
      blocked &&
        h(
          "div",
          { className: "rounded-xl bg-white/10 p-3 flex flex-col gap-1" },
          h("p", { className: "text-sm font-semibold text-[#f0c98a]" }, validation.length + " timetable issue" + (validation.length === 1 ? "" : "s") + " to fix first — see the Timetable tab:"),
          validation.slice(0, 4).map((v, i) => h("p", { key: i, className: "text-xs text-white/70" }, "· " + v.message)),
          validation.length > 4 && h("p", { className: "text-xs text-white/50" }, "…and " + (validation.length - 4) + " more")
        ),
      h("p", { className: "text-sm text-white/70" }, board.published ? "The board is live for players right now." : "The board is currently hidden from players."),
      h(
        Button,
        {
          size: "lg",
          variant: board.published ? "secondary" : "primary",
          className: board.published ? "!bg-transparent !text-white !border-white/30" : "",
          onClick: togglePublish,
          disabled: blocked,
        },
        board.published ? "Unpublish" : "Publish game board"
      ),
      h("button", { className: "text-sm text-white/60 underline text-left", onClick: () => navigate("/portal/board") }, "Preview this week's game →")
      ),
      h(MvpResultsPanel, { mvp }),
      h(EmailPlayersPanel, null)
    );
  }

  // Email players (2 Oct 2026). The site doesn't send email itself: each
  // button opens a pre-written Gmail message with every recipient in BCC,
  // and the coordinator checks it and hits Send from their own Gmail. Uses
  // no Netlify email quota. "Copy emails" is the fallback for any other
  // email app. Recipients come from /api/coordinator/emails.
  function EmailPlayersPanel() {
    const [data, setData] = React.useState(null);
    const [error, setError] = React.useState(null);
    const [copied, setCopied] = React.useState(null);

    React.useEffect(() => {
      GUWH.Identity.authFetch("/api/coordinator/emails")
        .then((r) => r.json())
        .then((d) => (d.ok ? setData(d) : setError(d.error || "Couldn't load member emails")))
        .catch((e) => setError(String(e)));
    }, []);

    if (error) return h("p", { className: "text-sm text-[var(--bad)] mt-6" }, error);
    if (!data) return null;

    const site = window.location.origin + window.location.pathname;
    const dateLabel = GUWH.formatDate(new Date(data.sessionDate + "T00:00:00"));
    const me = GUWH.Identity.currentMember();
    const signOff = me && me.firstName ? me.firstName : "Geelong Underwater Hockey";

    const emails = {
      reminder: {
        label: "Wednesday reminder",
        who: "All members",
        to: data.allEmails,
        subject: "Underwater hockey " + dateLabel + " - are you in?",
        body:
          "Hi all,\n\n" +
          "We're on " + dateLabel + ", " + GUWH.club.sessionTime + " at " + GUWH.club.venue + ".\n\n" +
          "Book in here (takes 5 seconds): " + site + "#/portal/dashboard\n\n" +
          "Bringing someone new? Their first three sessions are free and we lend the gear.\n\n" +
          "See you in the pool,\n" + signOff,
      },
      teams: {
        label: "Teams are up",
        who: "Players booked in",
        to: data.confirmedEmails,
        subject: "Teams are up for " + dateLabel,
        body:
          "Hi all,\n\n" +
          "Teams and the timetable for " + dateLabel + " are up: " + site + "#/portal/board\n\n" +
          "Can't make it any more? Hit \"Can't Make It\" on your Dashboard so we can rebalance the teams.\n\n" +
          "See you in the pool,\n" + signOff,
      },
    };

    function gmailUrl(e) {
      return "https://mail.google.com/mail/?view=cm&fs=1" +
        "&bcc=" + encodeURIComponent(e.to.join(",")) +
        "&su=" + encodeURIComponent(e.subject) +
        "&body=" + encodeURIComponent(e.body);
    }
    function copy(key, e) {
      const text = e.to.join(", ");
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => setCopied(key)).catch(() => {});
    }

    return h(
      "div",
      { className: "mt-6 rounded-2xl bg-white ring-1 ring-black/5 p-5 max-w-md" },
      h("h3", { className: "font-display font-bold text-[var(--ink)]" }, "Email players"),
      h("p", { className: "text-xs text-[var(--ink-soft)] mt-1 mb-4" }, "Opens a ready-to-send message in your Gmail, everyone in BCC. Check it, then hit Send."),
      Object.keys(emails).map((key) => {
        const e = emails[key];
        const disabled = e.to.length === 0 || (key === "teams" && !data.published);
        return h(
          "div",
          { key, className: "flex flex-wrap items-center justify-between gap-2 py-3 border-t border-black/5" },
          h(
            "div",
            null,
            h("p", { className: "text-sm font-semibold text-[var(--ink)]" }, e.label),
            h("p", { className: "text-xs text-[var(--ink-soft)]" },
              e.who + " · " + e.to.length + (e.to.length === 1 ? " person" : " people") +
              (key === "teams" && !data.published ? " · publish the board first" : ""))
          ),
          h(
            "div",
            { className: "flex items-center gap-2" },
            h("button", { type: "button", className: "text-xs text-[var(--accent-dark)] font-semibold underline disabled:opacity-40", disabled: e.to.length === 0, onClick: () => copy(key, e) }, copied === key ? "Copied" : "Copy emails"),
            disabled
              ? h("span", { className: "rounded-full bg-black/5 text-[var(--ink-soft)] px-3.5 py-2 text-sm font-semibold" }, "Open in Gmail")
              : h("a", { href: gmailUrl(e), target: "_blank", rel: "noopener", className: "rounded-full bg-[var(--accent)] text-white px-3.5 py-2 text-sm font-semibold hover:opacity-90" }, "Open in Gmail")
          )
        );
      })
    );
  }

  // MVP votes — read-only for coordinators/admins (arrange_teams), cast by
  // each game's referees on the Game Board page (see gameboard.js's
  // MvpVoteCard and _shared/game-mvp.mts).
  function MvpResultsPanel({ mvp }) {
    if (!mvp || !mvp.canViewResults) return null;
    // Per game (5 Nov 2026): each game's winners from the ballot that counts
    // (the first-listed referee who voted), and which referees have voted.
    const games = (mvp.results || []).filter((g) => (g.referees || []).length);
    const night = mvp.nightResults || [];
    return h(
      "div",
      { className: "rounded-2xl border-2 border-black/5 p-5 sm:p-6 max-w-md mt-6" },
      h("h3", { className: "font-display font-bold text-[var(--ink)] mb-1" }, "MVP votes"),
      games.length === 0 && night.length === 0 && h("p", { className: "text-sm text-[var(--ink-soft)]" }, "No referees on any game yet. Referees vote from This Week's Game once the board is published."),
      h(
        "div",
        { className: "flex flex-col gap-3" },
        games.map((g) =>
          h(
            "div",
            { key: g.poolGameId, className: "rounded-xl bg-[var(--sand)] p-3.5" },
            h("p", { className: "text-sm font-bold text-[var(--ink)]" }, g.label),
            (g.winners || []).length
              ? h("div", { className: "mt-1 flex flex-col gap-0.5" }, g.winners.map((w) => h("p", { key: w.category, className: "text-xs text-[var(--ink)]" }, h("span", { className: "font-semibold" }, w.label + ": "), w.name)))
              : h("p", { className: "mt-1 text-xs text-[var(--ink-soft)]" }, "No votes yet."),
            g.note && h("p", { className: "mt-1 text-xs text-[var(--ink-soft)]" }, '"' + g.note + '"'),
            h(
              "p",
              { className: "mt-1.5 text-[11px] text-[var(--ink-soft)]" },
              "Refs: " + g.referees.map((r) => r.name + (r.counts ? " (counts)" : r.voted ? " (voted, not counted)" : " (not voted)")).join(", ")
            )
          )
        ),
        // Nights before per-game voting.
        night.map((r) =>
          h(
            "div",
            { key: r.nomineeId, className: "rounded-xl bg-[var(--sand)] p-3.5" },
            h(
              "div",
              { className: "flex items-center justify-between" },
              h("p", { className: "text-sm font-bold text-[var(--ink)]" }, r.name),
              h(Pill, { tone: "accent", className: "!py-0.5 !px-2 !text-[10px]" }, r.votes + " vote" + (r.votes === 1 ? "" : "s"))
            ),
            h("div", { className: "mt-1.5 flex flex-col gap-0.5" }, r.notes.map((n, i) => h("p", { key: i, className: "text-xs text-[var(--ink-soft)]" }, n.by + (n.note ? ': "' + n.note + '"' : ""))))
          )
        )
      )
    );
  }

  // "Tonight at a glance" (12 Oct 2026): one line of status across the
  // whole Wednesday job, refreshed each time the tab changes. Each figure
  // comes from the same endpoint its own tab uses.
  function TonightStrip() {
    const [st, setSt] = React.useState(null);
    React.useEffect(() => {
      let off = false, seq = 0, timer = null;
      const get = (u) => GUWH.Identity.authFetch(u).then((r) => r.json()).catch(() => ({ ok: false }));
      function refresh() {
      const mine = ++seq;
      Promise.all([get("/api/coordinator/teams"), get("/api/coordinator/schedule")]).then(([t, sc]) => {
        if (off || mine !== seq) return;
        const upcoming = t.ok ? t.sessionDate : null;
        (upcoming ? get("/api/coordinator/scores?date=" + upcoming) : Promise.resolve({ ok: false })).then((scr) => {
          if (off || mine !== seq) return;
          let games = 0, scored = 0;
          if (scr.ok) scr.games.forEach((row) => row.poolGames.forEach((pg) => { games++; if (pg.blackScore != null && pg.whiteScore != null) scored++; }));
          setSt({
            booked: t.ok ? t.confirmed.length : null,
            unassigned: t.ok ? t.unassigned.length : null,
            published: t.ok ? !!t.published : null,
            issues: sc.ok ? (sc.validation || []).length : null,
            games, scored,
          });
        });
      });
      }
      refresh();
      // Re-check shortly after any change (debounced) so the counts match
      // what's on screen - e.g. returning players auto-placed on Teams load.
      const onChange = () => { clearTimeout(timer); timer = setTimeout(refresh, 400); };
      window.addEventListener("guwh:coord-changed", onChange);
      return () => { off = true; clearTimeout(timer); window.removeEventListener("guwh:coord-changed", onChange); };
    }, []);
    if (!st) return null;
    const chip = (label, value, tone) =>
      h(
        "div",
        { className: cx("rounded-xl px-3 py-2 min-w-[96px]", tone === "warn" ? "bg-[var(--warn-10)]" : tone === "good" ? "bg-[var(--good-15)]" : "bg-white ring-1 ring-black/5") },
        h("p", { className: "text-[10px] font-bold uppercase tracking-wide text-[var(--ink-soft)]" }, label),
        h("p", { className: "font-display font-bold text-[var(--ink)] tabular-nums" }, value)
      );
    // The "Bookings close in..." chip went with the cut-off (20 Oct 2026).
    // Nothing closes any more, so a countdown would be inventing a deadline
    // the members' side no longer has. "Booked in" is the live number.
    return h(
      "div",
      { className: "flex flex-wrap gap-2 mb-6" },
      chip("Booked in", st.booked == null ? "—" : String(st.booked)),
      chip("Unassigned", st.unassigned == null ? "—" : String(st.unassigned), st.unassigned > 0 ? "warn" : null),
      chip("Timetable", st.issues == null ? "—" : st.issues === 0 ? "Ready" : st.issues + (st.issues === 1 ? " issue" : " issues"), st.issues > 0 ? "warn" : st.issues === 0 ? "good" : null),
      chip("Board", st.published == null ? "—" : st.published ? "Published" : "Not published", st.published ? "good" : null),
      chip("Scores", st.games ? st.scored + " of " + st.games : "—", st.games && st.scored === st.games ? "good" : null)
    );
  }

  function CoordinatorPage({ tab }) {
    const activeTab = tab || "teams";
    return h(
      Container,
      { className: "py-10 sm:py-14 max-w-4xl" },
      h(SectionHeading, { eyebrow: "Game Coordination", title: GUWH.formatDate(upcomingWednesdayLocal()), sub: "Set up this week's teams and timetable, publish it, then enter the scores. The roll is under Attendance." }),
      h(TonightStrip),
      h(CoordinatorTabs, { active: activeTab }),
      activeTab === "teams" && h(TeamsTab),
      activeTab === "schedule" && h(ScheduleTab),
      activeTab === "scores" && h(ScoresTab),
      activeTab === "publish" && h(PublishTab)
    );
  }

  // ---------------------------------------------------------------- Attendance (own top-level page)
  // Moved out of Game Coordination (13 Sept 2026, Cheongy's request) into
  // its own Admin Functions menu item — same AttendanceTab/HistoryTab built
  // earlier, just no longer nested under Teams/Timetable/Publish.
  const ATTENDANCE_TABS = [
    { key: "roll", label: "Roll", path: "/attendance" },
    { key: "history", label: "History", path: "/attendance/history", adminOnly: true },
  ];

  function AttendanceTabs({ active, isAdmin }) {
    const tabs = ATTENDANCE_TABS.filter((t) => !t.adminOnly || isAdmin);
    return h(
      "div",
      { className: "flex flex-wrap gap-2 mb-8 border-b border-black/10" },
      tabs.map((t) =>
        h(
          "button",
          {
            key: t.key,
            onClick: () => navigate(t.path),
            className: cx(
              "px-4 py-3 text-sm font-semibold border-b-2 -mb-px transition",
              active === t.key ? "border-[var(--accent)] text-[var(--accent-dark)]" : "border-transparent text-[var(--ink-soft)] hover:text-[var(--ink)]"
            ),
          },
          t.label
        )
      )
    );
  }

  function AttendancePage({ tab }) {
    const activeTab = tab || "roll";
    const isAdmin = !!(GUWH.Identity && GUWH.Identity.hasRole && GUWH.Identity.hasRole("administrator"));
    return h(
      Container,
      { className: "py-10 sm:py-14 max-w-4xl" },
      h(SectionHeading, { eyebrow: "Attendance", title: "Roll call", sub: "Who's booked in, who turned up, and past rolls. Pick the week below." }),
      h(AttendanceTabs, { active: activeTab, isAdmin }),
      activeTab === "roll" && h(AttendanceTab),
      activeTab === "history" && (isAdmin ? h(HistoryTab) : h("p", { className: "text-sm text-[var(--ink-soft)]" }, "Administrators only."))
    );
  }

  GUWH.Pages.Coordinator = CoordinatorPage;
  GUWH.Pages.Attendance = AttendancePage;
})();
