// Keeps properties/{pid}/kioskSummary/nextBill in sync so the wall tablet can show the
// next bill without read access to raw utilities (amount omitted when masked).
import { onDocumentUpdated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { getFirestore } from 'firebase-admin/firestore';
import { REGION } from './config';
import { computeNextBill, type UtilityLike } from './pure';

export async function refreshNextBill(propertyId: string): Promise<void> {
  const db = getFirestore();
  const [property, utilities] = await Promise.all([
    db.doc(`properties/${propertyId}`).get(),
    db.collection(`properties/${propertyId}/utilities`).get(),
  ]);
  const ref = db.doc(`properties/${propertyId}/kioskSummary/nextBill`);
  if (!property.exists) {
    await ref.delete();
    return;
  }
  const mask = property.get('kioskSettings.maskFinancialAmounts') !== false;
  const summary = computeNextBill(utilities.docs.map((d) => d.data() as UtilityLike), mask, Date.now());
  if (summary) await ref.set(summary);
  else await ref.delete();
}

export const syncNextBillOnUtilityWrite = onDocumentWritten({ document: 'properties/{pid}/utilities/{utilityId}', region: REGION }, (event) =>
  refreshNextBill(event.params.pid),
);

export const syncNextBillOnMaskChange = onDocumentUpdated({ document: 'properties/{pid}', region: REGION }, async (event) => {
  const before = event.data?.before.get('kioskSettings.maskFinancialAmounts');
  const after = event.data?.after.get('kioskSettings.maskFinancialAmounts');
  if (before !== after) await refreshNextBill(event.params.pid);
});
