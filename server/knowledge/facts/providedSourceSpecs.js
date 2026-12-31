const sourceId='svpcet-user-knowledge-base-2026-27-md';
export const phdPublishedFeeTerms='Registration fee: INR 5,000 (one time, paid at provisional admission). Annual fee: INR 50,000 per year, payable in two instalments of INR 25,000. From the second year onward, instalments are due by 15 June and 15 December each year. A late fee of INR 50 per day may apply for delayed payment.';
// Exact source statements, independently checked by the existing evidence matcher.
export const providedSourceSpecs=[
 ['registration_fee',5000,'one_time','Registration fee: INR 5,000 (one time, paid at provisional admission).'],
 ['annual_fee',50000,'annual','Annual fee: INR 50,000 per year, payable in two instalments of INR 25,000.'],
 ['instalment',25000,'other','Annual fee: INR 50,000 per year, payable in two instalments of INR 25,000.'],
 ['late_fee_per_day',50,'other','A late fee of INR 50 per day may apply for delayed payment.']
].map(([componentCode,amount,paymentFrequency,anchor])=>({
 factType:'fee_component',topicKey:'fees',fieldKey:componentCode,programmeId:'phd',routeId:'research',categoryId:'all_categories',
 typed:{feeKey:'phd_user_2026_27',rowLabel:'Published Ph.D. fee components',componentCode,amount,currencyCode:'INR',paymentFrequency,refundable:false,mandatory:componentCode!=='late_fee_per_day',publishedTerms:phdPublishedFeeTerms},
 evidence:[{sourceId,after:'Ph.D. Fees',anchor}]
}));
