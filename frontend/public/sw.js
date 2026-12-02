const CACHE_NAME = "nexio-cache-v1";

self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

// Receive daily study reminder
self.addEventListener("push", (event) => {
  let data = {};

  if (event.data) {
    try {
      data = event.data.json();
    } catch {
      data = { body: event.data.text() };
    }
  }

  const title = data.title || "Your study time is now!";

  const options = {
    body:
      data.body ||
      "Time to start studying. Open NEXIO and achieve your daily goal! 📚",
    icon: "/nexio.png",
    badge: "/nexio.png",
    tag: "nexio-daily-study-alarm",
    renotify: true,
    requireInteraction: true,
    vibrate: [500, 300, 500, 300, 1000],
    actions: [
      {
        action: "stop-alarm",
        title: "Stop alarm",
      },
      {
        action: "open-nexio",
        title: "Open NEXIO",
      },
    ],
  };

  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);

      // Start the in-app alarm on open NEXIO tabs
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      for (const client of windows) {
        client.postMessage({
          type: "NEXIO_START_ALARM",
        });
      }
    })()
  );
});

// Handle notification button clicks
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });

      if (event.action === "stop-alarm") {
        for (const client of windows) {
          client.postMessage({
            type: "NEXIO_STOP_ALARM",
          });
        }
        return;
      }

      if (windows.length > 0) {
        const client = windows[0];

        await client.focus();

        if (event.action === "open-nexio") {
          client.navigate("/");
        }

        return;
      }

      await self.clients.openWindow("/");
    })()
  );
});