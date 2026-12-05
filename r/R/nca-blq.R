# Records below the limit of quantification (BLQ) in NCA. Import stores them as
# DV 0 with BLQ 1 and, where stated, their limit in LLOQ. NCA handles each one
# by its position in the subject's profile after its (last) dose relative to
# the measurable concentrations (above zero and not BLQ) there, as the user's
# named rule says
# (packages/core/src/tools/lib/nca-blq.ts names the rules; R gets only what
# each position becomes):
#   leading   before the first measurable concentration (all of them, when
#             the subject has none),
#   embedded  between two measurable concentrations,
#   trailing  after the last measurable concentration.
# Each position is handled as "zero" (a concentration of 0), "missing" (the
# record is left out) or "lloq-half" (half the record's LLOQ).
#
# A concentration of 0 that is not flagged BLQ is a measured 0 and is kept as
# it is; PKNCA's own conc.blq handling is switched off ("keep") so that the
# named rule is the only one applied.

# The observations (ID, TIME, DV, BLQ, LLOQ) with the rule applied: BLQ records
# handled as missing are dropped, the others get DV 0 or LLOQ/2 and keep BLQ 1,
# so that the terminal phase is never fitted on them. rule is
# {leading, embedded, trailing}, NULL when the Dataset has no BLQ records.
# doses holds each subject's (last) dose: the profile starts there.
apply_blq_rule <- function(observations, doses, rule) {
  blq <- observations$BLQ == 1
  if (!any(blq)) return(observations)
  if (is.null(rule)) {
    stop("The Dataset has records below the limit of quantification and no BLQ rule was given.")
  }
  position <- blq_positions(observations, doses)
  treatment <- rep(NA_character_, nrow(observations))
  for (where in c("leading", "embedded", "trailing")) {
    treatment[blq & position == where] <- rule[[where]]
  }
  halved <- treatment %in% "lloq-half"
  unstated <- halved & is.na(observations$LLOQ)
  if (any(unstated)) {
    stop(sprintf(
      "Subject %s has a record below the limit of quantification without its limit (LLOQ), which the LLOQ/2 rule needs. Re-import the Dataset with the LLOQ, or choose another BLQ rule.",
      format(observations$ID[unstated][1L])
    ))
  }
  observations$DV[treatment %in% "zero"] <- 0
  observations$DV[halved] <- observations$LLOQ[halved] / 2
  observations[!(treatment %in% "missing"), ]
}

# Each observation's position ("leading", "embedded" or "trailing") relative
# to its subject's measurable concentrations from the dose on. Samples before
# the dose are leading: a measurable one there (an endogenous level, say) does
# not start the profile.
blq_positions <- function(observations, doses) {
  after_dose <- observations$TIME >= doses$TIME[match(observations$ID, doses$ID)]
  measurable <- measurable_concentrations(observations) & after_dose
  position <- rep("embedded", nrow(observations))
  for (id in unique(observations$ID)) {
    mine <- observations$ID == id
    times <- observations$TIME[mine & measurable]
    if (length(times) == 0L) {
      position[mine] <- "leading"
      next
    }
    position[mine & observations$TIME < min(times)] <- "leading"
    position[mine & observations$TIME > max(times)] <- "trailing"
  }
  position
}

# Which observations are measurable concentrations: above zero and not BLQ.
# Only these may be in a terminal-phase (λz) fit.
measurable_concentrations <- function(observations) {
  observations$BLQ != 1 & !is.na(observations$DV) & observations$DV > 0
}
