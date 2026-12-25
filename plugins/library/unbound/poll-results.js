typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-poll-results",
  name: "Poll results",
  description: "Shows how a poll stands before you vote. You can still go back and vote.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Poll Results", by: ["adrian"] },
  start(api) {
    const d = api.discord;
    /** Discord hides the results of a poll that is open and that you didn't vote in. */
    function hidden(m) {
      const poll = m && m.id && m.poll;
      if (!poll || (poll.expiry && new Date(poll.expiry) <= Date.now())) return false;
      const results = poll.results || {};
      return !results.is_finalized && !results.isFinalized && !(results.answer_counts || results.answerCounts || []).some((a) => a.me_voted || a.meVoted);
    }
    function show(channelId, messages) {
      const polls = d.props("getPollState", "updatePollState");
      if (!polls || !channelId) return;
      messages.forEach((m) => {
        if (hidden(m) && !polls.getPollState(channelId, m.id)) polls.updatePollState(channelId, m.id, (before) => Object.assign({ channelId: channelId, selectedAnswerIds: new Set(), submitting: false, editing: false }, before, { showResults: true }));
      });
    }
    d.on("LOAD_MESSAGES_SUCCESS", (event) => show(event.channelId, event.messages || []));
    d.on("MESSAGE_CREATE", (event) => { if (event.message && event.message.poll) show(event.channelId || event.message.channel_id, [event.message]); });
    const open = d.channelId();
    if (open) show(open, d.loaded(open));
  },
});
