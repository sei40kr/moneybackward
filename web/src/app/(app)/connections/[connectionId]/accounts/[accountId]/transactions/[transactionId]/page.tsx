import { Suspense } from "react";
import { EXPORTED_IDS } from "../../../../../../../../routes";
import { TransactionsScreen } from "../screen";

export const generateStaticParams = () => [
  {
    connectionId: EXPORTED_IDS,
    accountId: EXPORTED_IDS,
    transactionId: EXPORTED_IDS,
  },
];

export default function TransactionPage() {
  return (
    <Suspense>
      <TransactionsScreen />
    </Suspense>
  );
}
