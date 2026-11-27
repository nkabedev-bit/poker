import { redirect } from "next/navigation";

/** The final's desk opens on its clock, as the evening's opens on its room. */
export default function FinalDeskPage() {
  redirect("/tma/final/control");
}
