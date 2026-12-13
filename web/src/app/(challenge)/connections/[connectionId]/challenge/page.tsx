import { EXPORTED_IDS } from "../../../../../routes";
import { ChallengeScreen } from "./screen";

export const generateStaticParams = () => [{ connectionId: EXPORTED_IDS }];

export default function ChallengePage() {
  return <ChallengeScreen />;
}
