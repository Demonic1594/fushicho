typeof fushicho === "object" && fushicho.plugins.register({
  id: "vencord-no-pending-count",
  name: "No pending count",
  description: "Removes the badges for friend requests and message requests.",
  version: "1.0.0",
  authors: ["Fushicho"],
  origin: { client: "vencord", plugin: "NoPendingCount", by: ["amia"], differs: "Without the Nitro offers badge, which was not found on Android." },
  settings: {
    items: [
      { type: "switch", key: "friends", title: "Friend requests", default: true },
      { type: "switch", key: "messages", title: "Message requests", default: true },
    ],
  },
  start(api) {
    const d = api.discord;
    const none = (key) => (args, original) => (api.settings.get(key) ? 0 : original(...args));
    d.replace("store:RelationshipStore", "getPendingCount", none("friends"));
    d.replace("path:modules/people/hooks/useFriendRequestCounts.tsx", "useIncomingFriendRequestCount", none("friends"));
    d.replace("path:modules/people/hooks/useFriendRequestCounts.tsx", "getIncomingFriendRequestCount", none("friends"));
    d.replace("store:MessageRequestStore", "getMessageRequestsCount", none("messages"));
    d.replace("store:SpamMessageRequestStore", "getSpamChannelsCount", none("messages"));
    d.replace("path:modules/message_request/hooks/useMessageRequestsCount.tsx", "useMessageRequestsCount", none("messages"));
  },
});
