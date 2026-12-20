/**
 * The couple's actual wedding details. Used by the seed and applied to existing databases by the
 * migration 20261220090000_rsvp_questionnaire (which only replaces empty/sample settings).
 * The wedding time and the venue address are deliberately not set here – they are entered in
 * Settings once known.
 */
export const WEDDING_DETAILS = {
  brideName: "מיקה",
  groomName: "אורי",
  weddingDate: "2027-07-29",
  venueName: "גן הפקאן",
} as const;

/** How the couple is displayed everywhere (coupleNames() of the details above). */
export const WEDDING_DISPLAY_NAME = "מיקה ואורי";
