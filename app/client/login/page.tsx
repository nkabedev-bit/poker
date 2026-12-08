import { readClientBotUsername } from "@/lib/client-bot/bot-username";
import { ClientLoginView } from "./login-view";

export const dynamic = "force-dynamic";

export default async function ClientLoginPage() {
  const botUsername = await readClientBotUsername();
  return <ClientLoginView botUsername={botUsername} />;
}
