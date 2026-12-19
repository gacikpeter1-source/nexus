/**
 * TypeScript Type Definitions
 * Based on: docs/02-database-schema.md
 */

import { Timestamp } from 'firebase/firestore';

// ==================== User Types ====================

export type UserRole = 'admin' | 'clubOwner' | 'trainer' | 'assistant' | 'user' | 'parent';

export type SubscriptionStatus = 'active' | 'trial' | 'expired' | 'cancelled' | 'pending';

export type SubscriptionPlan = 'trial' | 'user' | 'club' | 'full';

export interface User {
  // Identity
  id: string;
  email: string;
  displayName: string;
  photoURL?: string;
  phoneNumber?: string;
  // Explicit opt-in required before a team's "urgent alert" SMS/voice-call
  // feature will contact this number — a phone number alone (also used for
  // e.g. emergencyContact display) is not consent to be texted/called.
  urgentAlertsOptIn?: boolean;

  // Role & Permissions
  role: UserRole;
  isSuperAdmin?: boolean;
  isSuperTrainer?: boolean;
  
  // Club & Team Memberships
  clubIds: string[];
  ownedClubIds: string[];
  teamIds?: string[];
  
  // Parent-Child Relationships
  parentIds?: string[];
  childIds?: string[];
  managedByParentId?: string;
  isParent?: boolean; // true when user has parent capability regardless of their hierarchy role
  
  // Profile Information
  dateOfBirth?: string;
  address?: string;
  emergencyContact?: {
    name: string;
    phone: string;
    relationship: string;
  };
  
  // Custom Fields
  customFields?: {
    [fieldKey: string]: any;
  };
  
  // Subscription Status
  subscriptionStatus?: SubscriptionStatus;
  subscriptionPlan?: SubscriptionPlan;
  subscriptionExpiryDate?: string;
  customerID?: string;
  
  // Notifications
  fcmToken?: string;
  fcmTokens?: string[]; // Support multiple devices
  lastTokenUpdate?: string;
  notificationPreferences?: {
    // Event Notifications
    eventCreated: boolean;
    eventModified: boolean;
    eventDeleted: boolean;
    eventReminders: boolean;
    
    // Waitlist Notifications
    waitlistPromotions: boolean;
    
    // Join Request Notifications
    joinRequests: boolean;
    
    // Chat Notifications
    chatMessages: boolean;
    chatMentions: boolean;
    chatHighPriority: boolean;
    
    // General Notifications
    teamUpdates: boolean;
    clubAnnouncements: boolean;
    systemNotifications: boolean;
  };
  
  // Email Notifications (same structure as push notifications)
  emailNotificationPreferences?: {
    eventCreated: boolean;
    eventModified: boolean;
    eventDeleted: boolean;
    eventReminders: boolean;
    waitlistPromotions: boolean;
    joinRequests: boolean;
    chatMessages: boolean;
    chatMentions: boolean;
    chatHighPriority: boolean;
    teamUpdates: boolean;
    clubAnnouncements: boolean;
    systemNotifications: boolean;
  };
  
  // Locale & Settings
  language?: string;
  theme?: 'light' | 'dark';
  timezone?: string;
  
  // Metadata
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
  lastLoginAt?: Timestamp | string;
  emailVerified: boolean;
}

// ==================== Club & Team Types ====================

export type TeamMemberRole = 'trainer' | 'assistant' | 'user';

export interface TeamMemberData {
  role: TeamMemberRole;
  joinedAt: Timestamp | string;
  addedBy?: string; // userId who added them
  
  // Team-specific profile (overrides global profile)
  teamProfile?: {
    position?: string;
    customFields?: {
      [fieldKey: string]: any;
    };
  };
}

export interface CustomFieldDefinition {
  type: 'text' | 'number' | 'date' | 'select';
  label: string;
  options?: string[]; // for select type
  required: boolean;
  visible: boolean; // visible to all members or trainers only
}

// ==================== Player Cards ====================
// One card per athlete (real user or child) per team — visible to every team
// member, editable by the athlete/parent themselves or by team staff. Its
// stat fields (goals, assists, etc.) are not stored — they're computed on
// the fly from Nomination game data.

export type PlayerPosition = 'goalie' | 'defence' | 'forward';
export type PlayerHandedness = 'left' | 'right';

export interface PlayerCard {
  id: string; // `${teamId}_${athleteId}`
  clubId: string;
  teamId: string;
  athleteId: string; // real user id or child id — same id used for stats/attendance
  position?: PlayerPosition;
  handedness?: PlayerHandedness;
  jerseyNumber?: number;
  photoURL?: string;
  photoStoragePath?: string;
  updatedAt: Timestamp | string;
  updatedBy?: string;
}

export interface Team {
  id: string;
  name: string;
  category?: string;
  description?: string;
  createdBy?: string; // User who created the team
  
  // Membership - NEW ENHANCED FORMAT (with roles per member)
  membersData?: {
    [userId: string]: TeamMemberData;
  };
  
  // Legacy format (keep for backward compatibility)
  members: string[];
  trainers: string[];
  assistants: string[];
  
  // Custom Fields Config (per team)
  customFieldDefinitions?: {
    [fieldKey: string]: CustomFieldDefinition;
  };
  
  // Configuration
  logoURL?: string;
  backgroundImageURL?: string; // Background image for team card
  homeVenue?: string;
  practiceSchedule?: string;
  
  // Invite Codes
  inviteCodes?: Array<{
    code: string;
    createdBy: string;
    createdAt: Timestamp | string;
    expiresAt?: Timestamp | string;
    usageCount?: number;
    maxUses?: number;
  }>;

  // Metadata
  createdAt?: string;
  updatedAt?: string;
}

export interface Club {
  id: string;
  name: string;
  clubType: string;
  clubCode: string;
  clubNumber?: string;
  logoURL?: string;
  // How the club's logo is displayed on the Dashboard club list — a small
  // circle badge next to the name, or a full-card background image behind
  // it. Defaults to 'avatar' when unset. Irrelevant if no logoURL is set.
  cardStyle?: 'avatar' | 'background';

  // Owner & Membership
  createdBy: string;
  superTrainer: string;
  ownerId?: string;
  
  // Members
  members: string[];
  trainers: string[];
  assistants: string[];
  
  // Teams (embedded)
  teams: Team[];
  
  // Subscription
  subscriptionActive: boolean;
  subscriptionType: 'voucher' | 'stripe' | 'trial';
  subscriptionDate?: string;
  subscriptionExpiryDate?: string;
  voucherCode?: string;
  customerID?: string; // Stripe customer id, once subscriptionType is 'stripe' — also how the webhook finds this club again
  stripeSubscriptionId?: string; // Stripe subscription id — not strictly needed to find the club (customerID already is), but useful for support/debugging
  
  // Configuration
  description?: string;
  contactEmail?: string;
  contactPhone?: string;
  address?: string;
  website?: string;
  
  // League Scraper Config
  leagueScraperConfigs?: {
    [teamId: string]: {
      url: string;
      teamIdentifier?: string;
      enabled: boolean;
      lastScrapedAt?: string;
    };
  };
  
  // Custom Fields Config
  memberCardFields?: {
    [fieldKey: string]: {
      label: string;
      type: 'text' | 'number' | 'date' | 'select';
      options?: string[];
      required: boolean;
      visible: boolean;
    };
  };
  
  // Metadata
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== Event Types ====================

export type EventType = 'club' | 'team' | 'personal';

// 'leagueGame' is a game auto-created from the league scraper (see
// services/firebase/leagueSchedule.ts) — kept distinct from 'game' so it gets
// its own calendar color and is never confused with a manually-created match.
export type EventCategory = 'game' | 'leagueGame' | 'tournament' | 'practice' | 'meeting' | 'testing' | 'custom';

export type EventResponse = 'confirmed' | 'declined' | 'maybe';

export type HomeOrAway = 'home' | 'away' | 'neutral';

export interface EventResponseData {
  response: EventResponse;
  timestamp: Timestamp | string;
  respondedBy?: string;
  message?: string; // Optional message for decline/maybe responses
  forAthletes?: string[]; // If set, RSVP applies only to these child user IDs (parent with multiple athletes)
}

export interface RecurrenceRule {
  frequency: 'daily' | 'weekly' | 'monthly';
  interval: number;
  endDate?: string;
  count?: number; // Number of occurrences
  daysOfWeek?: number[];
}

// ==================== Rink Schedule (TV board) ====================

export interface RinkHall {
  id: string;
  name: string; // e.g. "Hall A", "Hall B — 1st/3"
}

export interface RinkScheduleEntry {
  id: string;
  hallId: string;
  name: string; // free text; matched by name against the club's teams
  teamId?: string; // set when `name` matched an existing team at publish time
  date: string; // anchor date "YYYY-MM-DD" the recurrence (if any) is built from
  startTime: string; // "HH:MM" 24h
  endTime: string; // "HH:MM" 24h
  room?: string; // undefined/empty = shown as "TBA" on the public board
  isRecurring: boolean;
  recurrenceRule?: RecurrenceRule;
  eventId?: string; // the calendar event this entry is published as (set after save)
}

export interface RinkSchedule {
  clubId: string;
  clubName: string; // denormalized — the public TV board is unauthenticated and can't read clubs/{clubId}
  clubAddress?: string;
  halls: RinkHall[];
  entries: RinkScheduleEntry[];
  updatedAt: Timestamp | string;
  updatedBy: string;
}

export interface EventResult {
  homeScore?: number;
  guestScore?: number;
  status: 'upcoming' | 'in_progress' | 'finished' | 'cancelled' | 'postponed';
  notes?: string;
}

export interface EventReminder {
  id: string;
  minutesBefore: number; // Total minutes before event
  // One-off events (isRecurring false): fires once, then this is set —
  // there's only ever one occurrence, so a boolean is enough.
  sent?: boolean;
  sentAt?: Timestamp | string;
  // Recurring events: a boolean can't track "already sent" across many
  // occurrences of the same series, so each occurrence date (YYYY-MM-DD)
  // this reminder has already fired for is recorded here instead — see
  // sendEventReminders in functions/src/index.ts.
  sentDates?: string[];
}

export interface LockPeriod {
  enabled: boolean;
  minutesBefore: number;
  notifyOnLock?: boolean;
}

// Simplified Calendar Event (for calendar views)
export interface CalendarEvent {
  id: string;
  title: string;
  description?: string;
  date: string;
  startTime?: string;
  duration?: number; // Duration in minutes
  endTime?: string;
  type?: 'personal' | 'team' | 'club'; // For backwards compatibility
  visibilityLevel?: 'personal' | 'team' | 'club'; // New field
  clubId?: string;
  teamId?: string;
  createdBy: string;
  location?: string;
  rsvpRequired?: boolean;
  rsvpDeadline?: string;
  participantLimit?: number | null; // Renamed from maxParticipants
  confirmedCount?: number;
  responses?: {
    [userId: string]: EventResponseData;
  };
  // Per-occurrence RSVP overrides for a recurring event, keyed by occurrence date
  // (YYYY-MM-DD). A user's entry here for a given date takes precedence over their
  // series-wide entry in `responses` when resolving that specific occurrence.
  occurrenceResponses?: {
    [date: string]: {
      [userId: string]: EventResponseData;
    };
  };
  waitlist?: string[];
  isRecurring?: boolean;
  recurrenceRule?: string;
  lockPeriod?: LockPeriod;
  reminders?: EventReminder[];
  attachmentUrl?: string;
  attachmentName?: string;
  lineup?: EventLineup;
  createdAt?: Timestamp | string;
  updatedAt?: Timestamp | string;
}

// ==================== Event Lineup ====================
// A trainer-built position/lane lineup for a single team event (game,
// tournament, practice, etc.) — visible to everyone who can see the event,
// editable by team staff. Sport determines the position shape: hockey and
// volleyball use repeating "lanes" (forward/defense lines, service
// rotations), football uses a formation-driven single XI on a pitch.
// Player ids are athlete ids — the same ids used as keys in
// event.responses, or inside a response's forAthletes for a parent's child.
export type LineupSport = 'hockey' | 'football' | 'volleyball';

export interface HockeyLineupLane {
  dl: string | null;
  dr: string | null;
  wl: string | null;
  wr: string | null;
  c: string | null;
}
export interface VolleyballLineupLane {
  p1: string | null;
  p2: string | null;
  p3: string | null;
  p4: string | null;
  p5: string | null;
  p6: string | null;
}

export interface EventLineup {
  sport: LineupSport;
  lanes?: (HockeyLineupLane | VolleyballLineupLane)[]; // hockey | volleyball
  goalies?: (string | null)[]; // hockey only — supports more than one (starter + backup)
  formation?: string; // football only, e.g. '4-3-3'
  assign?: Record<string, string | null>; // football only, pitch slot id -> athlete id
  updatedAt: Timestamp | string;
  updatedBy: string;
}

export interface Event {
  id: string;
  title: string;
  type?: EventType; // For backwards compatibility
  visibilityLevel?: 'personal' | 'team' | 'club'; // New field
  category?: EventCategory;
  
  // Associations
  clubId?: string;
  teamId?: string;
  seasonId?: string;
  createdBy: string;
  
  // Date & Time
  date: string;
  time?: string;
  startTime?: string;
  duration?: number; // Duration in minutes
  endTime?: string;
  allDay?: boolean;
  
  // Location
  location?: string;
  homeOrAway?: HomeOrAway;
  address?: string;
  
  // Description
  description?: string;
  notes?: string;
  
  // Attendance Limits
  maxAttendees?: number; // Legacy field
  participantLimit?: number | null; // New field
  confirmedCount: number;
  
  // RSVP
  rsvpRequired?: boolean;
  rsvpDeadline?: string;
  
  // Responses
  responses: {
    [userId: string]: EventResponseData;
  };

  // Per-occurrence RSVP overrides for a recurring event, keyed by occurrence date
  // (YYYY-MM-DD). A user's entry here for a given date takes precedence over their
  // series-wide entry in `responses` when resolving that specific occurrence.
  occurrenceResponses?: {
    [date: string]: {
      [userId: string]: EventResponseData;
    };
  };

  // Waitlist — ordered queue (FIFO). At most one invite is ever "live" at a
  // time: when a slot frees, the first waitlisted user gets pendingInvite
  // with a response window; if they accept/decline (or the window lapses),
  // the next slot check invites whoever is now first. See
  // functions/src/index.ts's promoteFromEventWaitlist / expireEventWaitlistInvites.
  waitlist?: string[];
  pendingInvite?: {
    userId: string;
    invitedAt: string; // ISO timestamp
    expiresAt: string; // ISO timestamp — after this, the invite is requeued and the next person is invited
  };

  // Goalie slots — a second, fully independent limit/count/waitlist/invite
  // track, same FIFO mechanics as the general one above but scoped to
  // whoever's PlayerCard.position is 'goalie' on this event's team. Not
  // carved out of participantLimit — a goalie RSVP never touches
  // confirmedCount/waitlist and a skater RSVP never touches these. An
  // unfilled goalie slot is never backfilled by a skater.
  goalieLimit?: number | null;
  confirmedGoalieCount?: number;
  goalieWaitlist?: string[];
  goaliePendingInvite?: {
    userId: string;
    invitedAt: string;
    expiresAt: string;
  };

  // Opponent
  homeTeam?: string;
  guestTeam?: string;
  opponent?: string;
  
  // Lock Period
  lockPeriodHours?: number; // Legacy field
  lockPeriod?: LockPeriod; // New field
  isLocked?: boolean;
  
  // Recurrence
  isRecurring?: boolean;
  recurrenceRule?: RecurrenceRule;
  parentEventId?: string;
  exceptions?: string[]; // ISO date strings (YYYY-MM-DD) of occurrences that have been overridden
  
  // Notifications
  reminderSent?: boolean;
  reminderSentAt?: Timestamp | string;
  notifyParticipants?: boolean;
  reminders?: EventReminder[];
  
  // Attachments
  attachmentUrl?: string;
  attachmentName?: string;

  // Lineup — see EventLineup
  lineup?: EventLineup;

  // Result
  result?: EventResult;

  // A REAL events/{id} document — exactly one per nomination (not per game;
  // nomination.games is irrelevant here), auto-created/kept-in-sync by
  // syncNominationInfoEvents in nominations.ts, so the whole team sees it on
  // the calendar, not just nominated athletes. Grayed out and read-only for
  // everyone except the nominated recipients listed in nominationRecipientIds
  // (flattened primary-list recipientIds) — EventDetail renders a dedicated
  // confirm/decline block for them that writes through respondToNomination,
  // which also keeps this event's responses/confirmedCount in sync. No
  // roster/athlete-name data lives here, just who's allowed to respond.
  isNominationInfo?: boolean;
  nominationId?: string;
  nominationRecipientIds?: string[];

  // Metadata
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== Chat Types ====================

export type ChatType = 'team' | 'club' | 'oneToOne' | 'group';

export interface Chat {
  id: string;
  name: string;
  type: ChatType;
  
  // Associations
  clubId?: string;
  teamId?: string;
  
  // Participants
  participants: string[];
  createdBy: string;
  
  // Unread Tracking
  unreadCounts?: {
    [userId: string]: number;
  };
  
  lastMessage?: {
    text: string;
    senderId: string;
    timestamp: Timestamp | string;
  };
  
  // Settings
  isArchived?: boolean;
  isPinned?: boolean;

  // Set once every participant has left (see deleteChat in
  // services/firebase/chats.ts) — participants is already empty by then,
  // so every chat-list query already hides it; this just marks it for the
  // cleanupDeletedChats Cloud Function to permanently purge after 60 days.
  deletedAt?: Timestamp | string;

  // Metadata
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface Message {
  id: string;
  text: string;
  senderId: string;
  senderName?: string;
  senderPhotoURL?: string;
  
  // Associations
  chatId?: string;
  teamId?: string;
  clubId?: string;
  
  // Attachments
  attachments?: {
    type: 'image' | 'file' | 'link';
    url: string;
    name?: string;
    size?: number;
  }[];
  
  // Reactions
  reactions?: {
    [emoji: string]: string[]; // emoji: array of userIds who reacted
  };
  
  // Reply/Thread
  replyTo?: string; // messageId being replied to
  replies?: number; // count of replies
  
  // Pin functionality
  isPinned?: boolean;
  pinnedBy?: string; // userId who pinned
  pinnedAt?: Timestamp | string;
  readBy?: string[]; // userIds who marked pinned message as read
  
  // Moderation
  isDeleted?: boolean;
  isEdited?: boolean;
  editedAt?: Timestamp | string;
  deletedAt?: Timestamp | string; // For 30-day cleanup
  
  // Metadata
  timestamp: Timestamp | string;
  createdAt: Timestamp | string;
  updatedAt?: Timestamp | string;
}

// ==================== Subscription Types ====================

export interface Subscription {
  id: string;
  type: 'club' | 'user';
  clubId?: string;
  userId?: string;
  
  // Plan Details
  plan: SubscriptionPlan;
  status: SubscriptionStatus;
  
  // Billing
  billingCycle: 'monthly' | 'yearly' | 'custom' | 'lifetime';
  amount?: number;
  currency?: string;
  
  // Dates
  startDate: string;
  expiryDate: string;
  renewalDate?: string;
  cancelledAt?: string;
  
  // Payment
  paymentMethod: 'voucher' | 'stripe' | 'manual';
  customerID?: string;
  subscriptionID?: string;
  voucherCode?: string;
  
  // Permissions
  features?: string[];
  maxTeams?: number;
  maxMembers?: number;
  
  // Metadata
  createdBy: string;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface Voucher {
  id: string;
  code: string;
  plan: SubscriptionPlan;
  duration?: number;
  isPermanent: boolean;
  
  // Usage Limits
  maxUses: number;
  usedCount: number;
  usedBy: {
    userId: string;
    clubId?: string;
    redeemedAt: string;
    note?: string;
  }[];
  
  // Validity
  status: 'active' | 'expired' | 'disabled';
  expirationDate: string;
  description: string;
  
  // Metadata
  createdBy: string;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// config/stripePrices — a single platform-wide doc, admin-editable, mapping
// each SubscriptionPlan to the Stripe Price id club owners actually pay
// for when they hit "Subscribe with card" (SubscriptionManagement.tsx). A
// plan with no price id here just doesn't show a Subscribe button for it —
// lets Stripe products/prices be set up (or changed) from the Stripe
// Dashboard without a code deploy. See createCheckoutSession in
// functions/src/index.ts, the only thing that reads this besides the UI.
export interface StripePricesConfig {
  prices: Partial<Record<SubscriptionPlan, string>>;
  updatedAt?: Timestamp | string;
}

// The app owner's own contact QR, shown on every standalone tournament's TV
// board (see TournamentTV.tsx) — admin-wide, not per-club/per-tournament.
// Scanning it opens /kontakt, a tiny public landing page offering WhatsApp
// or SMS (a QR can only encode one URL, not a choice — see ContactChoice.tsx).
export interface CommercialQrConfig {
  enabled: boolean;
  phone: string;  // E.164, e.g. "+421949257430"
  label: string;  // short caption shown under the QR on the TV board
  updatedAt?: Timestamp | string;
}

// ==================== Other Types ====================

export interface JoinRequest {
  id: string;
  type: 'club' | 'team';
  userId: string;
  clubId: string;
  teamId?: string;
  status: 'pending' | 'approved' | 'rejected';
  message?: string;
  responseMessage?: string;
  reviewedBy?: string;
  reviewedAt?: Timestamp | string;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface ParentChildRelationship {
  id: string;
  parentId: string;
  childId: string;
  requestedBy: string;
  status: 'pending' | 'approved' | 'rejected';
  message?: string;
  approvedBy?: string;
  approvedAt?: Timestamp | string;
  rejectedBy?: string;
  rejectionReason?: string;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface Season {
  id: string;
  name: string;
  clubId: string;
  startDate: string;
  endDate: string;
  isActive: boolean;
  description?: string;
  notes?: string;
  createdBy: string;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface Attendance {
  id: string;
  eventId?: string;
  clubId: string;
  teamId: string;
  sessionDate: string;
  sessionType: 'practice' | 'game' | 'meeting' | 'other';
  records: {
    [userId: string]: {
      status: 'present' | 'absent' | 'excused' | 'late';
      arrivedAt?: string;
      leftAt?: string;
      duration?: number;
      notes?: string;
    };
  };
  takenBy: string;
  totalMembers: number;
  presentCount: number;
  absentCount: number;
  lateCount: number;
  attendanceRate: number;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== League Schedule Types ====================

export interface LeagueGame {
  id: string;
  clubId: string;
  teamId: string;
  seasonId?: string;
  
  // Game details
  homeTeam: string;
  guestTeam: string;
  date: string;          // YYYY-MM-DD format
  time: string;          // HH:MM format
  round?: string;
  location?: string;
  
  // Results
  result?: string;       // "3:2" format
  homeScore?: number;
  guestScore?: number;
  status: 'upcoming' | 'played' | 'cancelled';
  
  // Scraper tracking
  source: 'scraped' | 'manual';
  scrapedId?: string;    // External ID from scraper
  lastSyncedAt?: string;
  
  // Calendar integration
  eventId?: string;      // Linked calendar event ID

  // Metadata
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// A scraped boxscore entry references a player the way the league site
// prints them (jersey number + name) plus this app's best guess at which
// Nexus athlete that is — the trainer confirms or corrects each one before
// anything is credited to a player card.
export interface BoxscorePersonRef {
  number?: string;
  name: string; // as scraped, "Firstname Lastname"
  suggestedAthleteId?: string;
  suggestedConfidence?: 'number' | 'name'; // how the suggestion was derived — absent if nothing matched
}

export interface BoxscoreGoalEntry {
  id: string;
  periodLabel: string; // e.g. "1. Tretina" — display only
  time: string;        // MM:SS in-period clock, as scraped
  scorer: BoxscorePersonRef;
  assists: BoxscorePersonRef[]; // 0-2
}

export interface BoxscorePenaltyEntry {
  id: string;
  periodLabel: string;
  time: string;
  player: BoxscorePersonRef;
  minutes: number;
  infraction?: string;
}

export interface BoxscoreReview {
  scrapedAt: string;
  goals: BoxscoreGoalEntry[];
  penalties: BoxscorePenaltyEntry[];
}

// ==================== Order Types ====================

export type OrderFieldType = 'text' | 'number' | 'select' | 'textarea' | 'date' | 'file' | 'heading' | 'photoProduct';
export type OrderStatus = 'active' | 'closed' | 'cancelled';
export type OrderCreatorRole = 'clubOwner' | 'trainer' | 'assistant';
export type OrderTargetAudience = 'club' | 'team';

// Standard poster sizes a 'photoProduct' field can offer, largest to smallest.
export const PHOTO_PRODUCT_SIZES = ['A5', 'A4', 'A3', 'A2', 'A1', 'A0'] as const;
export type PhotoProductSize = typeof PHOTO_PRODUCT_SIZES[number];
// Response key used for a 'photoProduct' field when the creator checked no
// sizes at all — a single plain quantity (e.g. wall calendars: one format,
// whatever the photographer delivers) instead of a per-size breakdown.
export const PHOTO_PRODUCT_NO_SIZE_KEY = 'qty';

// A pricing breakpoint: "price" is the TOTAL price once the respondent orders
// at least "minQty" of this item (matches how photographers' price sheets are
// printed — e.g. "16ks = 16€", "32ks = 28€"). The per-unit rate for a given
// quantity is derived as price/minQty of the highest tier the quantity
// reaches, then multiplied back out — so a single tier {minQty:1, price:8}
// behaves as a flat per-unit price, while several tiers reproduce a
// volume-discount price sheet. See priceForTiers() in services/firebase/orders.ts.
export interface OrderFieldPriceTier {
  minQty: number;
  price: number;
}

// A free-unit breakpoint: once the linked field's quantity reaches "minQty",
// this many units of this field's chosen size become free (price-deducted)
// — e.g. the price sheet's "32ks sport cards = 1 free A4 team poster",
// "48ks = 2 free". See freeUnitsForTiers() in services/firebase/orders.ts.
export interface OrderFieldFreeUnitTier {
  minQty: number;
  freeUnits: number;
}

export interface OrderField {
  id: string;
  label: string;
  type: OrderFieldType;
  options?: string[]; // For select fields; for 'photoProduct', the enabled sizes (subset of PHOTO_PRODUCT_SIZES)
  min?: number; // For number fields
  max?: number; // For number fields
  step?: number; // For number fields — value must be an exact multiple of this (e.g. sold in packs of 16)
  // Per-size unit price for a 'photoProduct' field that has sizes enabled
  // (e.g. A5 -> 8, A4 -> 10). A size with no entry here just isn't priced.
  sizePrices?: Partial<Record<PhotoProductSize, number>>;
  // Volume-tiered pricing for a 'number' field, or a 'photoProduct' field with
  // no sizes enabled (its single plain quantity).
  priceTiers?: OrderFieldPriceTier[];
  // Conditional discount: when set, this field's price switches from
  // sizePrices to discountSizePrices for any respondent whose quantity on
  // the referenced field (by id) is above zero — e.g. cheaper poster prices
  // for anyone who also ordered sport cards. Falls back to sizePrices for
  // any size missing from discountSizePrices.
  discountIfFieldId?: string;
  discountSizePrices?: Partial<Record<PhotoProductSize, number>>;
  // Free-unit bonus: once the linked field's quantity (by id) reaches a
  // tier breakpoint, that many units of freeUnitsSize on THIS field are
  // deducted from the charged quantity (capped at however many the
  // respondent actually ordered) — e.g. ordering enough sport cards makes
  // some of the team poster's A4 units free.
  freeUnitsIfFieldId?: string;
  freeUnitsSize?: PhotoProductSize;
  freeUnitsTiers?: OrderFieldFreeUnitTier[];
  // Marks this field as resolvable from the respondent's own profile instead
  // of typed by hand — see RespondToOrder's prefill resolution. 'playerName'
  // resolves to the respondent's linked child (or stays manual if they have
  // none); 'phone' resolves to their profile phoneNumber; 'category' resolves
  // to the order's own team (if team-targeted) or the respondent's team
  // within the club (if club-wide); 'email' resolves to their account email.
  // A resolved 'playerName'/'phone'/'category' value is shown read-only and
  // requires the respondent to tick a confirmation checkbox (it's identity-
  // sensitive); 'email' is pre-filled into a normal editable input instead —
  // lower-stakes, and more likely to need a one-off correction (e.g. a
  // different delivery address) than someone else's name or team.
  autofill?: 'playerName' | 'phone' | 'category' | 'email';
  required: boolean;
  order: number;
  placeholder?: string;
  helpText?: string;
}

export interface Order {
  id?: string;
  clubId: string;
  teamId?: string; // Only for trainer/assistant orders
  createdBy: string;
  creatorName: string;
  creatorRole: OrderCreatorRole;
  
  // Order details
  title: string;
  description?: string;
  deadline: Timestamp | string;
  status: OrderStatus;
  
  // Dynamic fields
  fields: OrderField[];
  
  // Target audience
  targetAudience: OrderTargetAudience;
  targetTeamIds?: string[]; // If targeting specific teams
  
  // Tracking
  responseCount: number;
  targetCount?: number; // Expected number of responses
  
  // Metadata
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface OrderResponse {
  id?: string;
  orderId: string;
  userId: string;
  userName: string;
  userEmail?: string;

  // Set when a parent submitted this on behalf of one of their child
  // athletes (see childIds on User) rather than for their own account —
  // lets one parent hold a separate response per child instead of being
  // limited to a single response per order. childName is a snapshot of the
  // child's display name at submission time, for display without a lookup.
  // Absent on a response made for the account's own owner (no children
  // involved, or an order a non-parent account responded to directly).
  childId?: string;
  childName?: string;

  // Field responses (fieldId -> value)
  responses: Record<string, any>;

  // File uploads (fieldId -> file URL)
  fileUploads?: Record<string, string>;

  // Payment checklist — staff (any club owner/trainer/assistant, or the
  // order's creator) tick this off once the respondent has physically paid;
  // absent/false means "not paid yet". The respondent can see their own
  // status but only staff can change it (see firestore.rules).
  paid?: boolean;
  paidAt?: Timestamp | string;
  paidBy?: string; // uid of the staff member who last toggled it

  // Timestamps
  submittedAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== Quick Ask ====================
// A one-question, real-time ask to a team — e.g. "who can attend training
// right now?" — for last-minute situations where a full Order (custom
// fields, deadline) would be slower than needed. Single Yes/No/Maybe
// response per person, stored directly on the doc (no subcollection) so the
// creator's live tally is just one onSnapshot away.

export type QuickAskChoice = 'yes' | 'no' | 'maybe';

export interface QuickAskResponseEntry {
  choice: QuickAskChoice;
  respondedAt: Timestamp | string;
}

export interface QuickAsk {
  id?: string;
  clubId: string;
  teamId: string;
  createdBy: string;
  creatorName: string;
  question: string;
  status: 'open' | 'closed';
  responses: Record<string, QuickAskResponseEntry>; // userId -> response
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== Nomination Types ====================
// Trainer-curated game/tournament rosters — distinct from open RSVP events.
// A nominated athlete only sees the game on their calendar once they confirm.

export type NominationKind = 'single' | 'tournament';
export type NominationEntryStatus = 'pending' | 'confirmed' | 'declined';

export interface GameGoalEvent {
  id: string;
  scorerId: string;        // athleteId of the scorer
  assistIds?: string[];    // 0-2 athleteIds
}

export interface GamePenaltyEvent {
  id: string;
  athleteId: string;
  minutes: number;         // 2, 5, or 10
}

export interface GameGoalieStat {
  athleteId: string;
  saves: number;
  goalsAgainst: number;
}

export interface NominationGame {
  id: string;
  date: string; // YYYY-MM-DD
  startTime?: string;
  location?: string;
  opponent?: string;
  teamScore?: number;      // manually entered by staff after the game, any time
  opponentScore?: number;

  // Per-game stat breakdown — entered by staff via "Take Stats", independent
  // of teamScore/opponentScore above (which stay the quick manual entry).
  goalEvents?: GameGoalEvent[];
  penaltyEvents?: GamePenaltyEvent[];
  goalieStats?: GameGoalieStat[];
}

// ==================== Tournament Bracket ====================
// A reusable multi-team group-stage + playoff bracket, attached to a
// tournament-kind Nomination. Every team slot is free text (most opponents
// aren't clubs registered in this app) — 'groupStanding'/'matchWinner'/
// 'matchLoser' slots auto-resolve once results are known, but staff can
// always override any slot to a fixed name, and clear the override to
// go back to auto-resolving.

export type BracketTeamRefType = 'manual' | 'groupStanding' | 'matchWinner' | 'matchLoser';

export interface BracketTeamRef {
  type: BracketTeamRefType;
  name?: string;        // 'manual' — the literal team name
  group?: string;       // 'groupStanding' — group id
  position?: number;    // 'groupStanding' — 1-indexed final standing in that group
  matchId?: string;     // 'matchWinner' / 'matchLoser' — which match's outcome to use
  override?: string;    // pins a non-'manual' slot to a fixed name; clear it to resume auto-resolving
}

export interface BracketGroup {
  id: string;
  name: string; // "A", "B", ...
}

export interface BracketMatch {
  id: string;
  matchNumber: number;   // display order / poster's match #
  round?: number;        // poster's IH column — heat/session number within the same start time
  groupId?: string;      // set for group-stage matches; absent for playoff matches
  label?: string;        // playoff round label — "SF1", "o 3. miesto", "Finále", etc.
  startTime?: string;
  surface?: string;      // which physical surface it's played on — a snapshot label (e.g.
                          // "Rink 1 – Half A"), picked from the tournament's rinks at creation
                          // time; not a live reference, so renaming/removing a rink later
                          // doesn't retroactively change already-scheduled matches.
  home: BracketTeamRef;
  away: BracketTeamRef;
  homeScore?: number; // for a set-based sport, this is sets WON — the match-level tally
  awayScore?: number; // derived from `sets`, not entered directly (see BracketSet)
  live?: boolean; // staff-toggled: currently in progress. Excluded from standings
                  // even once scores are entered — flip it off once the game ends
                  // and the same score becomes final and counts.
  sets?: BracketSet[]; // set-based sports only (volleyball/tennis/table tennis) —
                        // each set's own score; homeScore/awayScore is just the count
                        // of sets each side won, kept in sync whenever this changes.
}

export interface BracketSet {
  home: number;
  away: number;
}

// A physical rink can be used whole, or split into simultaneous mini-surfaces:
//   full            — one surface, the whole sheet
//   halfCrossIce    — split at the red/center line into 2 surfaces (each uses one goal)
//   thirdsCrossIce  — split at both blue lines into 3 surfaces
//   halfLengthwise  — split along the boards into 2 long, narrow surfaces
export type RinkLayout = 'full' | 'halfCrossIce' | 'thirdsCrossIce' | 'halfLengthwise';

export interface TournamentRink {
  id: string;
  name: string; // "Rink 1", "Rink 2", ...
  layout: RinkLayout;
}

// A fixed-clock-time pause (ice resurfacing, etc.) that blocks every playing
// surface at once — see applyRinkAwareSchedule in utils/tournamentBracket.ts,
// which shifts games around these, and the schedule list/TV board, which
// display them as their own entry alongside the matches.
export interface MaintenanceWindow {
  start: string; // "HH:MM"
  end: string;   // "HH:MM"
  // Overrides the generic "Údržba ľadovej plochy" shown for this window
  // everywhere maintenance windows render — e.g. a lunch break is still a
  // gap with no games, but isn't ice maintenance. Absent for a normal one.
  label?: string;
}

export interface TournamentBracket {
  groups: BracketGroup[];
  matches: BracketMatch[];
  rinks?: TournamentRink[];
  bestOf?: 3 | 5; // set-based sports only — sets needed to win is ceil(bestOf / 2)
  maintenanceWindows?: MaintenanceWindow[];
}

// ==================== Individual-elimination bracket (karate, taekwondo,
// kickboxing, MMA, ...) ====================
// Separate from TournamentBracket above: these sports pit individual
// athletes (not teams) against each other in straight knockout brackets —
// usually several independent ones per event, one per weight/age division —
// decided by a declared winner + method rather than a numeric score.

export type CombatMatchMethod = 'decision' | 'points' | 'ko' | 'tko' | 'submission' | 'dq' | 'walkover';

export type CombatSlotRefType = 'manual' | 'matchWinner';

export interface CombatSlotRef {
  type: CombatSlotRefType;
  name?: string;      // 'manual' — the literal participant name (or "BYE")
  matchId?: string;   // 'matchWinner' — which earlier match's winner advances into this slot
}

export interface CombatMatch {
  id: string;
  matchNumber: number;
  round: number;      // 1 = first round, increasing toward the final
  label?: string;      // auto-generated: "Final", "Semifinal", "Quarterfinal", "Round of 16", ...
  startTime?: string;
  surface?: string;    // which mat/ring/cage — a snapshot label, same convention as BracketMatch.surface
  home: CombatSlotRef;
  away: CombatSlotRef;
  winner?: 'home' | 'away';
  method?: CombatMatchMethod;
  live?: boolean;
  // Running point tally while `live` — a scoreboard display, not the
  // authoritative result (that's winner/method, set once the bout ends).
  // Point-sparring styles (karate, taekwondo) use this; a bout decided by
  // stoppage/submission may just leave it at 0:0 or skip it entirely.
  homeScore?: number;
  awayScore?: number;
}

export interface CombatDivision {
  id: string;
  name: string;              // e.g. "-60kg Men", "Cadets Female -55kg"
  participants: string[];    // seeded order — participants[0] is the top seed
  matches: CombatMatch[];    // this division's own single-elimination bracket
}

export interface CombatBracket {
  divisions: CombatDivision[];
  rinks?: TournamentRink[]; // mats/rings/cages — shared across every division
}

export interface NominationEntry {
  athleteId: string;       // child id, the user's own id, or a generated id for a manual entry
  isChild: boolean;
  isManual?: boolean;      // no linked account — trainer typed the name directly, no notification/response possible
  isGoalie?: boolean;      // snapshotted from the team's player cards (PlayerCard.position) at add time — same source as the event goalieLimit track, counted separately from primarySize/goalieSize
  recipientIds: string[];  // child.parentIds when isChild, [athleteId] for a real user, [] for a manual entry
  displayName: string;     // child name if isChild, else the user's name — snapshot at nomination time
  status: NominationEntryStatus;
  order: number;           // display/priority order within its list (primary slot or backlog rank)
  respondedBy?: string;    // which recipient actually responded (relevant for co-parents)
  respondedAt?: Timestamp | string;
  noResponseAlertSent?: boolean; // set by the deadline Cloud Function so trainers aren't re-notified daily
}

export interface Nomination {
  id: string;
  clubId: string;
  teamId: string;
  createdBy: string;

  title: string;
  kind: NominationKind;
  // Which sport this is — see src/constants/sports.ts. Only meaningful for
  // kind: 'tournament' (drives venue terminology in TournamentBracketSection,
  // e.g. Rink vs. Pitch vs. Court); absent means hockey wording, same as
  // every nomination created before this field existed.
  sport?: string;
  games: NominationGame[]; // optional detailed schedule — one entry for 'single', multiple for 'tournament'; may be empty

  // The actual game/tournament day — deliberately separate from games[]
  // (which may be empty or hold multiple dates for a tournament) and from
  // deadline (the RSVP response deadline, not the game day). This is the
  // one date that always exists and drives the single auto-synced calendar
  // event's date — see syncNominationInfoEvents in nominations.ts.
  gameDate: string; // YYYY-MM-DD
  startTime?: string; // HH:MM — when the day's event actually starts, shown to every nominated recipient
  endTime?: string; // HH:MM — optional, same visibility as startTime

  // Free text every nominated recipient can see on the synced calendar event
  // (e.g. "40€ per player, bring a white jersey") — distinct from a per-game
  // opponent/location note, this is a general note for the whole nomination.
  description?: string;

  deadline: Timestamp | string;
  primarySize: number;       // target skater count, same informational-only role as Event.participantLimit
  goalieSize?: number;       // target goalie count, counted separately from primarySize — same split as Event.goalieLimit vs participantLimit
  cancelled?: boolean;

  // Multi-team group-stage + playoff schedule, shown on the public Tournament
  // results page alongside the roster — see TournamentBracket for details.
  bracket?: TournamentBracket;

  // Which bracket team name (a literal resolved name, e.g. "Sršne KE") is THIS
  // club's own team, in this tournament's bracket. Staff-set, shared with every
  // viewer — used both to highlight the team in the schedule and to pull this
  // tournament's games into the team's Stats (Games & Results / Team Overview).
  favoriteTeamName?: string;

  // Keyed by athleteId — a map (not an array) so recipients can be granted
  // narrow update rights and so an athlete can't appear twice in the same list.
  primary: Record<string, NominationEntry>;
  backlog: Record<string, NominationEntry>;

  // Flattened union of every entry's recipientIds, kept in sync on every write.
  // Lets Firestore rules grant read access without a collection-group query.
  allRecipientIds: string[];

  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== Public Tournament Mirror ====================
// A sanitized copy of ONE tournament Nomination, kept in sync by a Cloud
// Function trigger (mirrorTournamentPublicData) — never written by the app
// directly. Deliberately carries ONLY what a public, unauthenticated TV/
// scoreboard display needs: title + bracket (team names, scores, schedule).
// It must never include `primary`/`backlog`/`allRecipientIds`/`createdBy` —
// those hold athlete/parent identities and stay private on the real
// Nomination document, which is never itself made publicly readable.
export interface PublicTournament {
  id: string; // same id as the source Nomination or standalone Tournament
  clubId?: string; // absent for a standalone (no-club) tournament
  teamId?: string; // absent for a standalone (no-club) tournament
  title: string;
  date?: string; // ISO YYYY-MM-DD — standalone tournaments only (club tournaments show gameDate from the nomination itself)
  location?: string; // from the first game — free text, no personal data
  sport?: string;
  backgroundImageUrl?: string; // TV board background — see StandaloneTournament
  bracket?: TournamentBracket;
  combatBracket?: CombatBracket;
  favoriteTeamName?: string;
  customQr?: StandaloneTournamentCustomQr; // see StandaloneTournament
  updatedAt: Timestamp | string;
}

// ==================== Standalone Tournaments ====================
// A tournament with no club/team attached at all — created as a quick,
// plain bracket/scoring tool (no roster, no RSVP, no chat notifications).
// Lives in its own top-level collection so it never depends on club
// membership; only its creator (or an admin) can manage it afterward.
// The public TV/scoreboard page (mirrorStandaloneTournamentPublicData)
// mirrors it into the SAME tournamentPublic collection used by club
// tournaments, keyed by this document's id — the /tv/:id page doesn't
// need to know or care which kind of tournament it came from.
export type TournamentFormatKey = 'roundRobin' | 'singleElimination' | 'doubleElimination' | 'groupsPlayoffs' | 'roundRobinPlacements' | 'custom';

export interface TournamentFormat {
  id: string;
  key: TournamentFormatKey;
  name: string;
  description?: string;
  isCustom?: boolean;   // false/absent for the 4 built-in formats — those can't be deleted
  createdBy?: string;   // uid — only set for a custom format
  createdAt?: Timestamp | string;
}

export interface StandaloneTournament {
  id: string;
  title: string;
  date?: string; // ISO YYYY-MM-DD — when the tournament itself takes place, not createdAt
  location?: string;
  // Optional — ties this tournament to one of the creator's clubs/teams so
  // its other staff (owner/trainers/assistants) get the same full access as
  // the creator, not just the creator alone. Left unset for a genuine
  // cross-club event only the creator manages. teamId is for display/
  // filtering only — access itself follows clubId staff, same as
  // nominations (isNominationStaff in firestore.rules).
  clubId?: string;
  teamId?: string;
  // Which sport this tournament is for — see src/constants/sports.ts. Drives
  // venue terminology always, and for an individualElimination-format sport
  // (karate, taekwondo, kickboxing, MMA) determines which bracket field below
  // is actually used: combatBracket instead of the team-score bracket.
  sport?: string;
  // Optional photo/graphic shown behind the whole TV board (see
  // TournamentTV.tsx) — a faded, blurred layer behind the scoreboard so it
  // doesn't fight live scores/standings for legibility. Uploaded during
  // creation, before the tournament id exists (see storage.ts's 'tournament'
  // category), so it's stored at a flat tournaments/backgrounds/ path.
  backgroundImageUrl?: string;
  creatorId: string;
  creatorEmail?: string; // where the "your tournament is ready" link + QR gets sent
  // Co-managers the creator added by email (see addTournamentManager) — get
  // the same full access as the creator over the tournament's own content
  // (bracket edits, finalize stats, team links), without needing a linked
  // club. Only the original creator (or an admin) can add/remove managers
  // themselves — this list is not itself self-service, so a manager can't
  // lock the creator out or add further managers on their own.
  managerIds?: string[];
  // Lets anyone who has this code — no Nexus account needed — update a
  // match's score/live flag, and nothing else (not team links, not
  // managers, not deleting the tournament). Redeeming it signs the caller
  // into an anonymous Firebase account and that uid, together with the
  // matching code, is checked server-side by the
  // updateStandaloneTournamentMatchScore Cloud Function — there is no
  // Firestore rule granting this, on purpose, since a rule can't cheaply
  // restrict a write to just those two fields on one match inside the
  // bracket. Absent/cleared disables code-based score entry entirely.
  // Only the creator (or an admin) can set/clear it — see managerIds.
  scoreAccessCode?: string;
  siteOrigin?: string;   // window.location.origin at creation time — lets the create-email
                          // Cloud Function build the right /tv/{id} link without hardcoding a domain
  // formatId/formatKey/bracket: team-score tournaments (groups + matches with a
  // numeric score) — see TournamentFormat. Absent for combat tournaments, which
  // use combatBracket instead; exactly one of bracket/combatBracket is set.
  formatId?: string;
  formatKey?: TournamentFormatKey; // denormalized so bracket-building logic doesn't need a formats lookup
  bracket?: TournamentBracket;
  // Individual-elimination tournaments (karate, taekwondo, kickboxing, MMA) —
  // one or more independent divisions (e.g. weight classes), each with its
  // own single-elimination bracket of named participants.
  combatBracket?: CombatBracket;
  // Per-team invite emails (team name -> email), collected at creation time —
  // sendTournamentCreatedEmail sends each one its own invite alongside the
  // creator's "your tournament is ready" email. Omitted entirely if the
  // creator didn't fill in any team emails.
  teamContacts?: Record<string, string>;
  // Team name -> the real Nexus club/team it's linked to, when that team was
  // added via an accepted Tournament Registration entry rather than typed in
  // free-hand (see CreateStandaloneTournament's "import from registration"
  // step). teamId is only set when the responding club picked one of its own
  // real teams — only those entries can be credited to a team's stats.
  linkedTeams?: Record<string, { clubId: string; teamId?: string }>;
  // Set once finalizeStandaloneTournamentStats (Cloud Function) has copied
  // this tournament's linked-team results into teamGameResults. Re-running
  // it (e.g. after a post-finalization score correction) just overwrites the
  // same docs — this timestamp only reflects the most recent sync.
  statsFinalizedAt?: Timestamp | string;
  // Free-text tag the creator adds (e.g. "Christmas U9") so the invited
  // club's inbox can search/find this tournament's emails later — folded
  // into the email subject, not shown anywhere else in the app.
  emailTag?: string;
  // Short numeric code (e.g. "482913") that /t/:code redirects to this
  // tournament's TV board — see services/firebase/tvShortCodes.ts. Much
  // easier to type into a smart TV's on-screen keyboard than the full
  // /tv/{id} URL. Minted once at creation; absent on tournaments created
  // before this existed (StandaloneTournamentDetail backfills it lazily).
  shortCode?: string;
  // A second, tournament-specific QR code shown on the TV board (see
  // TournamentTV.tsx), centered between the app's own "scan to follow" QR
  // and the admin-wide commercial QR — any creator/manager can set one,
  // unlike the commercial QR which is admin-only and the same on every
  // board. Either the creator types a URL and the board generates the QR
  // image itself (same as the other two), or they upload an already-made
  // QR code image (e.g. a sponsor's own code) to show as-is.
  customQr?: StandaloneTournamentCustomQr;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface StandaloneTournamentCustomQr {
  enabled: boolean;
  mode: 'url' | 'image';
  url?: string;       // mode 'url' — encoded into a QR client-side on the TV board
  imageUrl?: string;  // mode 'image' — an already-made QR image, shown as-is
  label?: string;     // short caption shown under the QR on the TV board
  updatedAt?: Timestamp | string;
}

// ==================== Tournament Registration ====================
// A separate, additional way to line up a standalone tournament's teams —
// the existing creation flow (type/paste/Excel names directly into the
// bracket) is untouched; this is a step that can optionally happen BEFORE
// it. The organizer invites known clubs; each invited club responds from
// inside the app (or, for a club not yet on Nexus, will later get an email
// with a no-login response link — not built yet, `token` below reserves the
// field for it). A club can respond more than once under different squad
// names, since one big roster is often split into several small-format
// entries for youth tournaments. Once the organizer closes registration,
// the accepted entries feed into CreateStandaloneTournament as a new team
// source alongside typing/pasting/Excel — not a replacement for them.
export type TournamentRegistrationStatus = 'open' | 'closed';
export type RegistrationEntryStatus = 'pending' | 'accepted' | 'declined';

export interface RegistrationEntry {
  id: string;
  registrationId: string;
  clubId?: string; // set when the invited club is a real Nexus club
  teamId?: string; // optional — a specific team within that club, if known
  clubName: string; // display name — the Nexus club's name, or a free-typed name for a club not on Nexus
  email?: string; // contact email for this invite; auto-suggested from Club.contactEmail, editable
  status: RegistrationEntryStatus;
  squadName?: string; // the name this entry is entering under — required once accepted
  invitedBy: string; // uid of whoever created this entry (the organizer, or the club adding another squad itself)
  respondedAt?: Timestamp | string;
  respondedBy?: string; // uid, for an in-app response
  token: string; // per-entry token — used by the no-login email response link (Phase 2)
  reminderSent?: boolean; // set once a deadline reminder has gone out for this entry, so it's never sent twice
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface TournamentRegistration {
  id: string;
  createdBy: string;
  title: string;
  category?: string; // e.g. "U10", or a birth-year range like "2012/2013" — self-declared, not validated
  sport?: string; // see src/constants/sports.ts
  deadline: string; // ISO date (YYYY-MM-DD)
  status: TournamentRegistrationStatus;
  siteOrigin?: string; // window.location.origin at creation time — fallback for emailed links if SITE_ORIGIN isn't set server-side
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== Cross-club tournament stats (Phase 4) ====================
// One finalized game per linked team, copied out of a standalone tournament's
// bracket by the finalizeStandaloneTournamentStats Cloud Function once the
// organizer runs "Finalize & sync stats" (StandaloneTournamentDetail). Only
// written server-side (Admin SDK) — a club reads its own via
// where('clubId','==',...) && where('teamId','==',...), same flat-collection
// pattern as registrationEntries. See StatsTab.tsx's "games" dashboard, which
// merges these in alongside its own club-run nominations/tournaments.
export type TeamGameOutcome = 'win' | 'loss' | 'draw';

export interface TeamGameResult {
  id: string;
  clubId: string;
  teamId: string;
  tournamentId: string;
  tournamentTitle: string;
  matchId: string;
  opponent: string;
  teamScore: number;
  opponentScore: number;
  outcome: TeamGameOutcome;
  date: string; // ISO date — the tournament's creation date (standalone tournaments are single-day events with no separate date field)
  sport?: string;
  updatedAt: Timestamp | string;
}

// ==================== Inventory (club/team equipment & loan tracking) ====================
// A staff-only tool for tracking equipment given to players (with an
// optional return date + deposit) and general stock counts (pucks, balls,
// etc.) — one club can have several inventories, each either club-wide or
// scoped to one team.
export type InventoryFieldType = 'text' | 'number' | 'date' | 'checkbox';

export interface InventoryField {
  id: string;
  label: string;
  type: InventoryFieldType;
  // Marks a field the app itself relies on, independent of its (renamable)
  // label — sendInventoryReturnReminders reads whichever field has each role
  // rather than looking for a field named a specific way.
  role?: 'returnDate' | 'returned';
}

export interface Inventory {
  id: string;
  clubId: string;
  teamId?: string; // absent = shared across the whole club, not one team
  name: string;
  fields: InventoryField[];
  createdBy: string;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

export interface InventoryItem {
  id: string;
  inventoryId: string;
  clubId: string;   // denormalized from the parent inventory, for rules + queries
  teamId?: string;  // denormalized from the parent inventory
  values: Record<string, string | number | boolean>; // fieldId -> value
  // Denormalized from `values`, via whichever field has that role (if any) —
  // see InventoryField.role.
  returnDate?: string; // ISO date
  returned?: boolean;
  reminderSent?: boolean; // set once sendInventoryReturnReminders has nudged staff about this item
  createdBy: string;
  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== Training Timer (synced interval/stopwatch tool) ====================
// A shared, club-scoped countdown any staff member (trainer/assistant/
// clubOwner) can join and follow in real time on their own device — e.g.
// 4 sets of 13 minutes with a 1-minute break between. Only the creator can
// change configuration or pause/resume/reset/end; anyone else who joins is
// read-only. Sync works by storing the wall-clock instant the current phase
// started (phaseStartedAt) — every viewer computes its own live countdown
// from that same timestamp instead of running an independent local clock,
// so devices can't drift apart or disagree after joining at different
// times. See utils/trainingTimerPhases.ts for the phase-sequence math.

export type TrainingTimerMode = 'intervals' | 'stopwatch';
export type TrainingTimerStatus = 'idle' | 'running' | 'paused' | 'finished';

export interface TrainingTimer {
  id: string;
  clubId: string;
  createdBy: string;
  createdByName: string; // denormalized for the club's timer list
  title?: string; // optional label, e.g. "U9 practice"
  mode: TrainingTimerMode;

  // Interval config — only meaningful when mode === 'intervals'. Ignored
  // (and can be left at defaults) for a plain stopwatch.
  sets: number; // e.g. 4
  workMinutes: number; // e.g. 13
  breakMinutes: number; // e.g. 1 — no trailing break is scheduled after the final set
  warningMinutesBefore: number; // heads-up alarm before each work interval ends, e.g. 2

  status: TrainingTimerStatus;
  // Which phase (0-indexed into buildPhases()'s sequence) is currently
  // live. For 'stopwatch' mode this stays 0 — there's only one open-ended
  // phase.
  currentPhaseIndex: number;
  // The wall-clock instant (ISO string) corresponding to zero elapsed time
  // in the CURRENT phase — absent while status is 'idle'. Pausing keeps
  // this fixed and records pausedAt; resuming shifts it forward by however
  // long the pause lasted, so elapsed time excludes time spent paused.
  phaseStartedAt?: string;
  pausedAt?: string;

  // Staff who have opened this session at least once — the audience for
  // phase-change/warning push notifications (see functions/src/index.ts's
  // onTrainingTimerPhaseChange), so pushes go only to trainers who actually
  // care about this specific timer, not every staff member in the club.
  // The creator is added automatically on create.
  participantIds?: string[];
  // Bookkeeping so the "N minutes left" push fires once per phase — set by
  // the checkTrainingTimerPhases Cloud Function, not the client.
  warningSentPhaseIndex?: number;

  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// ==================== Cognitive Training (TV + phone synced drills) ====================
// Players solve tasks shown on a big public screen (no login) while doing
// physical exercise; the trainer's phone shows the same task plus its
// correct answer and records who got it right. See
// utils/cognitiveSessionPhases.ts for the phase-sequence math — the same
// wall-clock-anchor trick as TrainingTimer, generalized to a heterogeneous
// countdown/task/break sequence instead of uniform work/break.
//
// Split into two Firestore documents, same reasoning as tournamentPublic:
// the TV is genuinely public and unauthenticated, so the document it reads
// must never contain a correctAnswer a viewer could read straight out of
// the network tab. CognitiveSessionPublic is a sanitized mirror kept in
// sync by the mirrorCognitiveSessionPublic Cloud Function trigger — no
// client, authenticated or not, writes it directly.

// No separate 'countdown' status — the 3-2-1 countdown is just the first
// phase in the sequence (see cognitiveSessionPhases.ts); status only tracks
// playback control, same shape as TrainingTimerStatus.
export type CognitiveSessionStatus = 'idle' | 'running' | 'paused' | 'finished';

// A single pre-generated task — opaque `content`/`correctAnswer` shapes are
// entirely up to the game module that generated them (see
// cognitiveTraining/registry.ts); core code never inspects them.
export interface CognitiveTask {
  taskIndex: number; // 0-indexed position in the plan
  content: unknown;
  correctAnswer: unknown;
}

// One selected player for a session — a real athlete (resolved the same way
// as nominations: children replace their parent on the roster) or a
// manually-typed guest with no account. Chosen once at setup time (with
// absentees unchecked) and frozen onto the session, replacing the old
// behavior of recomputing the full team roster live on every open.
export interface CognitiveParticipant {
  // Always present — a real athlete's UID, or a synthetic id generated at
  // setup time for a guest (e.g. "guest_0_<timestamp>"). Keeping every
  // participant keyed uniformly is what lets a guest's results also live
  // in the results subcollection (surviving a reload, visible to the
  // trainer) without ever being queryable against a real user or any
  // OTHER session — "hostia sa ukladajú len v rámci daného cvičenia".
  athleteId: string;
  displayName: string;
  isGuest: boolean;
}

// One tap the trainer recorded for one athlete on one task. Lives in the
// cognitiveSessions/{id}/results/{athleteId} subcollection (see
// CognitiveResultDoc) rather than embedded in the session doc — a document
// per athlete is what lets Firestore rules give a player read access to
// only their own results, never anyone else's.
export interface CognitiveTaskResult {
  taskIndex: number;
  correct: boolean;
}

// PRIVATE — cognitiveSessions/{id}/results/{athleteId}. One per
// participant, including guests (keyed by their synthetic id) — a guest
// simply has no real account that could ever read it back under
// isAthleteOwner, so in practice only staff ever see a guest's doc. Doc id
// is the participant's athleteId.
export interface CognitiveResultDoc {
  athleteId: string;
  displayName: string;
  entries: CognitiveTaskResult[];
  updatedAt: Timestamp | string;
}

// PRIVATE — cognitiveSessions/{id}. Staff-only (trainer/assistant/clubOwner),
// same trust model as trainingTimers: only the creator controls playback,
// but any staff member recording results would be reasonable too (see the
// Firestore rules comment for the exact split).
// A named subset of participants (e.g. "Skupina 1") — only meaningful
// when groupMode is 'alternating', where exactly one group is "active"
// (scored) per round, cycling in array order: activeGroupIndex =
// roundIndex % groups.length (see utils/cognitiveSessionPhases.ts's
// resolveActiveGroup). A participant in no group always plays, every
// round, regardless of groupMode.
export interface CognitiveGroup {
  id: string;
  name: string;
  athleteIds: string[]; // subset of participants[].athleteId — a given athleteId belongs to at most one group
}

export interface CognitiveSession {
  id: string;
  clubId: string;
  teamId?: string;
  createdBy: string;
  createdByName: string;

  gameId: string; // key into the game module registry
  gameConfig: Record<string, unknown>; // opaque to core — passed straight to the game's generateTasks()

  participants: CognitiveParticipant[]; // selected at setup — team athletes (absentees unchecked) + any guests
  // Optional grouping of participants (e.g. squad 1 vs squad 2) — absent
  // or empty means no grouping, same as before. groupMode decides whether
  // every group plays every round ('simultaneous', the default — groups
  // are then just labels) or they take turns ('alternating').
  groups?: CognitiveGroup[];
  groupMode?: 'simultaneous' | 'alternating';
  // Flattened copy of participants[].athleteId — Firestore rules can't map
  // over an array of objects, so this plain string array is what actually
  // lets a participant (or their parent) read their own session doc; same
  // "keep a flat id array for rule-matching" trick as Nomination's
  // allRecipientIds.
  participantIds: string[];

  // A round is a physical training cycle (e.g. 1 minute of exercise) during
  // which tasks keep rotating every taskDisplaySec — NOT one task per
  // round. In 'interval' mode, rounds advance automatically every roundSec
  // (+ breakSec rest between them) for roundCount rounds total, same
  // whole-sequence wall-clock anchor as before. In 'manual' mode there's no
  // fixed round length or count — the trainer advances with a button
  // (advanceCognitiveRound), each round getting its own currentRoundStartAt
  // anchor instead of one anchor for the whole sequence.
  roundMode: 'interval' | 'manual';
  roundSec: number; // 'interval' mode only
  roundCount: number; // 'interval' mode only
  breakSec: number; // rest between rounds (0 — no break) — 'interval' mode only, never mid-round
  taskDisplaySec: number; // how long each individual task stays on screen before the next one
  // After a task has been showing for answerRevealDelaySec, the TV also
  // shows the correct answer for answerRevealDurationSec before the next
  // task — the trainer's own phone always shows it immediately, with no
  // delay (see CognitiveTaskViewTrainer). 0 means the TV never reveals it.
  answerRevealDelaySec: number;
  answerRevealDurationSec: number;
  countdownSec: number; // 3-2-1 before the first task
  fontScale?: number; // TV content font-size multiplier, trainer-adjustable

  // What tapping a player's row records — the OTHER state is the default
  // for every player on that task, so the trainer only has to tap the
  // minority (e.g. mark the few who got it wrong, leave everyone else as
  // correct by default).
  markingMode: 'markCorrect' | 'markIncorrect';
  // A tap within this many seconds after the active task changes still
  // attributes to the PREVIOUS task, not the new one — covers the trainer
  // still tapping for a task that just ended.
  tapGraceSec: number;

  plan: CognitiveTask[]; // pre-generated — length depends on roundMode (see services/firebase/cognitiveSessions.ts); includes correctAnswer, mirrored publicly in full (see CognitiveSessionPublic doc comment)

  status: CognitiveSessionStatus;
  // The wall-clock instant (ISO string) the countdown began — absent while
  // idle. Pausing freezes elapsed time via pausedAt; resuming shifts this
  // forward by the pause duration, same trick as TrainingTimer's
  // phaseStartedAt. In 'interval' mode this anchors the WHOLE sequence; in
  // 'manual' mode it anchors only the countdown + first round, after which
  // currentRoundStartAt takes over.
  startAt?: string;
  pausedAt?: string;

  // 'manual' mode only — which round is active and when IT started
  // (reset by advanceCognitiveRound each time the trainer advances).
  currentRoundIndex?: number;
  currentRoundStartAt?: string;

  createdAt: Timestamp | string;
  updatedAt: Timestamp | string;
}

// PUBLIC mirror — cognitiveSessionsPublic/{id}. World-readable, written only
// by the Cloud Function trigger. Unlike before, this now DOES include each
// task's correctAnswer — the TV needs it to show the reveal after
// answerRevealDelaySec. This is a deliberate, confirmed trade-off: anyone
// inspecting network traffic could read upcoming answers early. Acceptable
// for a gym training drill; deliberately NOT how recordCognitiveTaskResult
// marks are handled, which stay private (see CognitiveResultDoc).
export interface CognitiveSessionPublic {
  gameId: string;
  gameConfig: Record<string, unknown>;
  roundMode: 'interval' | 'manual';
  roundSec: number;
  roundCount: number;
  breakSec: number;
  taskDisplaySec: number;
  answerRevealDelaySec: number;
  answerRevealDurationSec: number;
  countdownSec: number;
  fontScale?: number;
  tasks: { taskIndex: number; content: unknown; correctAnswer: unknown }[];
  status: CognitiveSessionStatus;
  startAt?: string;
  pausedAt?: string;
  currentRoundIndex?: number;
  currentRoundStartAt?: string;
  // Names only — never athleteIds, since this doc is world-readable and
  // the TV has no business knowing who's in which group, only what to
  // call the one currently active (see resolveActiveGroup).
  groups?: { id: string; name: string }[];
  groupMode?: 'simultaneous' | 'alternating';
}

// clubs/{clubId}/cognitiveTemplates/{id} — a saved setup (game + timing +
// marking mode) a trainer can reload instead of reconfiguring every time.
// Deliberately excludes participants — who's present changes every session.
export interface CognitiveTemplate {
  id: string;
  clubId: string;
  name: string;
  createdBy: string;
  gameId: string;
  gameConfig: Record<string, unknown>;
  roundMode: 'interval' | 'manual';
  roundSec: number;
  roundCount: number;
  breakSec: number;
  taskDisplaySec: number;
  answerRevealDelaySec: number;
  answerRevealDurationSec: number;
  countdownSec: number;
  markingMode: 'markCorrect' | 'markIncorrect';
  tapGraceSec: number;
  createdAt: Timestamp | string;
}

