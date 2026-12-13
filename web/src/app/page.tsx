import { redirect } from "next/navigation";
import { CONNECTIONS } from "../routes";

export default function Home() {
  redirect(CONNECTIONS);
}
