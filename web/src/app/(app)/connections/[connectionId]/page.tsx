import { EXPORTED_IDS } from "../../../../routes";
import { ConnectionScreen } from "./screen";

export const generateStaticParams = () => [{ connectionId: EXPORTED_IDS }];

export default function ConnectionPage() {
  return <ConnectionScreen />;
}
