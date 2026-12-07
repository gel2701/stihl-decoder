/**
 * src/legal/confirmedOperatorProfile.js
 *
 * Phase DE-4C — operator identity confirmed by the owner on 2026-12-07.
 *
 * The values below are not inferred or invented: the owner supplied them
 * verbatim as the business identity of this site (company name, the natural
 * person behind it, the postal address, the contact e-mail and the person
 * responsible under § 18 (2) MStV). They back the German imprint (§ 5 DDG)
 * and the controller block of the German privacy notice (Art. 13 GDPR).
 *
 * Precedence: environment variables (Render Environment) still win over this
 * profile, so an operator can rotate a value without a code change. Fields the
 * owner did not confirm (phone, commercial register, VAT ID) stay empty here;
 * the imprint renders an explicit "not supplied" note rather than claiming
 * they do not exist.
 */

export const CONFIRMED_OPERATOR_PROFILE = Object.freeze({
  confirmedAt: '2026-12-07',
  confirmedBy: 'Owner of STIHLDecoder (Snip-life)',
  companyName: 'Snip-life',
  postalAddress: 'Marga Klompéstraat 35\n7741 ZR Coevorden\nNiederlande',
  contactEmail: 'support@snip-life.nl',
  responsiblePerson: 'Gellius Snippe',
  responsibleAddress: 'Marga Klompéstraat 35\n7741 ZR Coevorden\nNiederlande',
  phone: null,
  commercialRegister: null,
  vatId: null
});
