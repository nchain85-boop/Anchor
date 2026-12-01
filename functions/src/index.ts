import { initializeApp } from 'firebase-admin/app';

initializeApp();

export { createKioskPairingCode, exchangeKioskPairingCode } from './kioskAuth';
export { syncNextBillOnUtilityWrite, syncNextBillOnMaskChange } from './kioskSummary';
