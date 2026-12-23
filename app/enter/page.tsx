"use client";

import { useEffect, useRef, useState } from "react";

export default function EnterPage() {
  const started = useRef(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = window.location.hash.slice(1);
    window.history.replaceState(null, "", "/enter");
    const invalid = "Ссылка устарела или уже использована.";
    void (async () => {
      try {
        const response = await fetch("/api/auth/one-time", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token }),
        });
        if (!response.ok) {
          setMessage(response.status < 500 ? invalid : "Не удалось войти на сайт.");
          return;
        }
        const { redirect } = await response.json();
        window.location.replace(redirect);
      } catch {
        setMessage("Не удалось связаться с сайтом.");
      }
    })();
  }, []);

  return (
    <main className="grid min-h-dvh place-items-center bg-neutral-950 px-6 text-center text-white">
      <section className="max-w-sm space-y-4" role="status">
        <h1 className="text-xl font-bold">{message || "Открываем профиль…"}</h1>
        {message && <>
          <p>Отправьте /start боту клуба в Telegram и нажмите «Войти на сайт» в новом сообщении.</p>
          <a className="inline-block py-3 underline" href="/client/login">Войти другим способом</a>
        </>}
      </section>
    </main>
  );
}
