import { Suspense } from "react";
import { EXPORTED_IDS } from "../../../../../../../routes";
import { TransactionsScreen } from "./screen";

export const generateStaticParams = () => [
  { connectionId: EXPORTED_IDS, accountId: EXPORTED_IDS },
];

export default function TransactionsPage() {
  return (
    <Suspense>
      <TransactionsScreen />
    </Suspense>
  );
}
