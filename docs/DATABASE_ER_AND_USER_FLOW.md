# Database ER diagram and user flow

## Entity relationship diagram (Prisma and PostgreSQL)

Generated from `server/prisma/schema.prisma`, which is the source of truth for types, defaults and indexes. View the Mermaid block on GitHub or at mermaid.live.

```mermaid
erDiagram
  User {
    string id PK
    string username UK
    string email UK
    string passwordHash
    string firstName
    string lastName
    string avatarUrl
    string bio
    string mentorBio
    string experienceLevel
    float virtualBalance
    boolean isVerified
    string verifiedReason
    string notificationToken
    datetime lastSeenAt
    datetime createdAt
    datetime firstStepsDismissedAt
    string pendingRoundId FK
  }

  Stock {
    string id PK
    string ticker UK
    string displayTicker
    string name
    string sector
    string industry
    float price
    float change
    float changePct
    float mcap
    float pe
    float high52
    float low52
    float volume
    datetime lastUpdated
  }

  StockHistory {
    string id PK
    string stockId FK
    datetime date
    float open
    float high
    float low
    float close
    float volume
  }

  Trade {
    string id PK
    string userId FK
    string stockId FK
    string side
    int quantity
    float executionPrice
    float totalValue
    string reason
    string parentTradeId
    datetime timestamp
  }

  PortfolioHolding {
    string id PK
    string userId FK
    string stockId FK
    int totalQuantity
    float averageCost
  }

  SentimentVote {
    string id PK
    string userId FK
    string stockId FK
    string vote
    datetime date
  }

  Signal {
    string id PK
    string stockId FK
    string verdict
    int confidence
    string reasoning
    float rsi
    float macd
    float buyProb
    float holdProb
    float sellProb
    float expectedSwing
    float usualSwing
    string swingLevel
    datetime asOf
    string modelVersion
    int communityScore
    int sentimentTotal
    string source
    datetime createdAt
  }

  ForumQuestion {
    string id PK
    string userId FK
    string title
    string body
    string_list tags
    int votes
    int views
    datetime createdAt
  }

  ForumAnswer {
    string id PK
    string questionId FK
    string userId FK
    string body
    int votes
    boolean isAccepted
    datetime createdAt
  }

  ForumVote {
    string id PK
    string userId FK
    string targetType
    string targetId
    int direction
  }

  TribeChannel {
    string id PK
    string name UK
    string slug UK
    string type
    string description
    datetime createdAt
  }

  ChatMessage {
    string id PK
    string channelId FK
    string userId FK
    string content
    boolean isBot
    datetime timestamp
    string pollId FK
    string roundId FK
  }

  TribePoll {
    string id PK
    string channelId FK
    string question
    string_list options
    json votes
    string createdBy
    datetime createdAt
    datetime endsAt
  }

  Document {
    string id PK
    string content
    string source
    string sourceId
    string ticker
    string_list tickerTag
    vector embedding
    datetime createdAt
  }

  FeedEvent {
    string id PK
    string userId FK
    string type
    string refId
    json payload
    string ticker
    boolean isPublic
    datetime createdAt
  }

  Notification {
    string id PK
    string userId FK
    string type
    string title
    string body
    json payload
    datetime readAt
    datetime createdAt
  }

  Follow {
    string id PK
    string followerId FK
    string followingId FK
    datetime createdAt
  }

  WatchlistItem {
    string id PK
    string userId FK
    string stockId FK
    datetime createdAt
  }

  PriceAlert {
    string id PK
    string userId FK
    string stockId FK
    float targetPrice
    string direction
    string frequency
    boolean isActive
    float lastPrice
    datetime triggeredAt
    datetime createdAt
  }

  NewsArticle {
    string id PK
    string url UK
    string title
    string description
    string content
    string summary
    string source
    string_list tickers
    string sentiment
    float sentScore
    datetime publishedAt
    datetime createdAt
  }

  LeaderboardSnapshot {
    string id PK
    string userId FK
    string period
    int rank
    int calls
    int correct
    float hitRate
    float baseline
    float low
    float returnsPct
    int tradeCount
    float winRate
    float portfolioValue
    datetime computedAt
  }

  ReplayRound {
    string id PK
    string stockId FK
    datetime cutDate
    json bars
    json outcomeBars
    float returnPct
    string outcome
    datetime createdAt
  }

  RoundCall {
    string id PK
    string roundId FK
    string userId FK
    string direction
    string reason
    boolean correct
    string channelId
    datetime createdAt
  }

  OosPrediction {
    string id PK
    string stockId FK
    datetime date
    float sellProb
    float holdProb
    float buyProb
    string modelVersion
  }

  CommunityCall {
    string id PK
    string userId FK
    string stockId FK
    string direction
    string reason
    datetime barDate
    float entryPrice
    string status
    float returnPct
    boolean correct
    datetime createdAt
  }

  CallBacking {
    string id PK
    string callId FK
    string userId FK
    datetime createdAt
  }

  ReplayRound |o--o{ User : "pendingRoundId"
  Stock ||--o{ StockHistory : "stockId"
  User ||--o{ Trade : "userId"
  Stock ||--o{ Trade : "stockId"
  User ||--o{ PortfolioHolding : "userId"
  Stock ||--o{ PortfolioHolding : "stockId"
  User ||--o{ SentimentVote : "userId"
  Stock ||--o{ SentimentVote : "stockId"
  Stock ||--o{ Signal : "stockId"
  User ||--o{ ForumQuestion : "userId"
  ForumQuestion ||--o{ ForumAnswer : "questionId"
  User ||--o{ ForumAnswer : "userId"
  User ||--o{ ForumVote : "userId"
  TribeChannel ||--o{ ChatMessage : "channelId"
  User ||--o{ ChatMessage : "userId"
  TribePoll |o--o{ ChatMessage : "pollId"
  ReplayRound |o--o{ ChatMessage : "roundId"
  TribeChannel ||--o{ TribePoll : "channelId"
  User ||--o{ FeedEvent : "userId"
  User ||--o{ Notification : "userId"
  User ||--o{ Follow : "followerId"
  User ||--o{ Follow : "followingId"
  User ||--o{ WatchlistItem : "userId"
  Stock ||--o{ WatchlistItem : "stockId"
  User ||--o{ PriceAlert : "userId"
  Stock ||--o{ PriceAlert : "stockId"
  User ||--o{ LeaderboardSnapshot : "userId"
  Stock ||--o{ ReplayRound : "stockId"
  ReplayRound ||--o{ RoundCall : "roundId"
  User ||--o{ RoundCall : "userId"
  Stock ||--o{ OosPrediction : "stockId"
  User ||--o{ CommunityCall : "userId"
  Stock ||--o{ CommunityCall : "stockId"
  CommunityCall ||--o{ CallBacking : "callId"
  User ||--o{ CallBacking : "userId"
  FeedEvent ||--o{ FeedReaction : "eventId"
  User ||--o{ FeedReaction : "userId"
  FeedEvent ||--o{ FeedComment : "eventId"
  User ||--o{ FeedComment : "userId"
  User ||--o{ TickerFollow : "userId"
  Stock ||--o{ TickerFollow : "stockId"

  FeedReaction {
    string id PK
    string eventId FK
    string userId FK
    string type
    datetime createdAt
  }

  FeedComment {
    string id PK
    string eventId FK
    string userId FK
    string body
    datetime createdAt
  }

  TickerFollow {
    string id PK
    string userId FK
    string stockId FK
    datetime createdAt
  }
```

## Notes

**One row per** (unique together):

- `StockHistory`: stockId, date
- `PortfolioHolding`: userId, stockId
- `SentimentVote`: userId, stockId
- `ForumVote`: userId, targetType, targetId
- `Follow`: followerId, followingId
- `WatchlistItem`: userId, stockId
- `ReplayRound`: stockId, cutDate
- `RoundCall`: roundId, userId
- `OosPrediction`: stockId, date, modelVersion
- `CallBacking`: callId, userId
- `FeedReaction`: eventId, userId (one reaction per person per post)
- `TickerFollow`: userId, stockId
- `CommunityCall`: userId, stockId, only while `status` is `open` (a partial index in the migration SQL, not in `schema.prisma`)

**No foreign key, checked in code or not at all:**

- `ForumVote.targetType` and `targetId` point at a question or an answer.
- `TribePoll.createdBy` is a user id. Votes are inside the `votes` JSON.
- `RoundCall.channelId` is the room whose card the call was made from, if any.
- `FeedEvent.ticker` is the stock's `displayTicker`, copied from the post. Following a stock filters the feed by it.
- `Trade.parentTradeId` is the copied trade, if any.
- `Document` (text and embedding) and `NewsArticle` (tickers as a list) are not linked to `Stock`.

**Rules worth knowing:**

- `StockHistory` has one bar per stock per day, dated UTC midnight, never newer than 31 days before today in India.
- `Signal` belongs to a stock, not a user. `source` is `model` or `no_signal`.
- `OosPrediction` holds what the model said about past dates it was not trained on. `ml-service/walk_forward.py --write` fills it.
- `LeaderboardSnapshot` holds Blind Replay standings. `returnsPct`, `tradeCount`, `winRate` and `portfolioValue` are old columns, kept but no longer written.
- `CommunityCall` is a person's BUY or SELL call, starting from the newest stored close. `status` is `open`, `scored` or `void`. It is scored after 5 trading days: right if the price moved more than 1.5% that way. `CallBacking` is one person backing one open call.
- `User.firstStepsDismissedAt` is set when the person hides the first steps card. Which steps are done is read from rounds, questions, Lounge messages and trades.
- `User.isVerified` is the Mentor badge, set from the Blind Replay record.
- Prisma also keeps its own `_prisma_migrations` table.

## User flow

1. **Try it.** A visitor plays a practice round on the landing page, without an account, then signs up or signs in and lands on `/app`.
2. **First steps.** Home shows three steps to a new player: play a round, ask a question, place a practice trade. The card goes when all are done or when hidden.
3. **Play Blind Replay** (`/app/replay`). See a real share with its name and dates hidden, call up, flat or down for the next 5 trading days, and give a reason if you like. The reveal shows the name, the outcome, the crowd's calls and the model's call (`ReplayRound`, `RoundCall`, `OosPrediction`).
4. **Look up shares.** Stocks show prices 31 days behind, what people here call, sentiment votes, a watchlist and price alerts.
5. **Trade with virtual money.** A popup on the stock shows cash, shares owned and the total before you confirm. A buy or sell writes a `Trade`, updates `PortfolioHolding` and the balance, and can add a feed event and a notification.
6. **Signals** (`/app/signals`). Post a BUY or SELL call with a reason, back other people's calls, and see results after 5 trading days. A second tab shows the model's signal: the likely size of moves, with a weak direction estimate.
7. **Learn with others.** Tribe rooms have chat, polls, shared Blind Replay rounds and FinBot. The forum has questions, answers and votes. Profiles can be followed.
8. **Measure progress.** The portfolio page, Hindsight (what a past trade would have done, from `StockHistory`) and the leaderboard. A player is ranked from 20 calls. The Mentor badge needs 100 calls and a result clearly better than always giving the most common answer.
