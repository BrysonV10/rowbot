import { Database } from "bun:sqlite";

const db = new Database("rowbot.sqlite");

// Initialize Database
export function initDB() {
    db.run(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            discord_id TEXT UNIQUE NOT NULL,
            discord_username TEXT,
            discord_nickname TEXT,
            concept2_token TEXT,
            concept2_refresh_token TEXT,
            concept2_account_id TEXT,
            pledge INTEGER DEFAULT 0,
            joined_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS activities (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER,
            concept2_log_id TEXT UNIQUE,
            meters INTEGER,
            date TEXT,
            type TEXT,
            verified BOOLEAN DEFAULT 0,
            verification_method TEXT DEFAULT 'none',
            FOREIGN KEY(user_id) REFERENCES users(id)
        )
    `);

    db.run(`
        CREATE TABLE IF NOT EXISTS showdowns (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user1_id INTEGER,
            user2_id INTEGER,
            FOREIGN KEY(user1_id) REFERENCES users(id),
            FOREIGN KEY(user2_id) REFERENCES users(id)
        )
    `);
    console.log("Database initialized");
}

export const dbHelpers = {
    getUser: (discordId) => {
        return db.query("SELECT * FROM users WHERE discord_id = ?").get(discordId);
    },
    getUserByConcept2Id: (c2Id) => {
        return db.query("SELECT * FROM users WHERE concept2_account_id = ?").get(c2Id);
    },
    createUser: (discordId, username, nickname) => {
        return db.run(
            "INSERT INTO users (discord_id, discord_username, discord_nickname) VALUES (?, ?, ?) ON CONFLICT(discord_id) DO UPDATE SET discord_username=excluded.discord_username, discord_nickname=excluded.discord_nickname",
            [discordId, username, nickname]
        );
    },
    updateTokens: (discordId, accessToken, refreshToken, accountId) => {
        return db.run(
            "UPDATE users SET concept2_token = ?, concept2_refresh_token = ?, concept2_account_id = ? WHERE discord_id = ?",
            [accessToken, refreshToken, accountId, discordId]
        );
    },
    clearTokens: (discordId) => {
        return db.run(
            "UPDATE users SET concept2_token = NULL, concept2_refresh_token = NULL WHERE discord_id = ?",
            [discordId]
        );
    },
    setPledge: (discordId, pledge) => {
        return db.run("UPDATE users SET pledge = ? WHERE discord_id = ?", [pledge, discordId]);
    },
    setNicknameById: (id, nickname) => {
        return db.run("UPDATE users SET discord_nickname = ? WHERE id = ?", [nickname, id]);
    },
    getAllUsers: () => {
        return db.query("SELECT * FROM users").all();
    },
    addActivity: (userId, logId, meters, date, type, verified, verificationMethod = 'none') => {
        let q = db.query("INSERT INTO activities (user_id, concept2_log_id, meters, date, type, verified, verification_method) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) ON CONFLICT(concept2_log_id) DO UPDATE SET meters=excluded.meters, verified=CASE WHEN activities.verified = 1 THEN 1 ELSE excluded.verified END, verification_method=CASE WHEN activities.verified = 1 THEN activities.verification_method ELSE excluded.verification_method END");
        return q.run(userId, logId, meters, date, type, verified, verificationMethod);
    },
    deleteActivity: (logId) => {
        return db.run("DELETE FROM activities WHERE concept2_log_id = ?", [logId]);
    },
    getUserActivities: (userId, startDate, endDate) => {
        return db.query(
            "SELECT * FROM activities WHERE user_id = ?1 AND date >= ?2 AND date <= ?3"
        ).all(userId, startDate, endDate);
    },
    getLeaderboardData: (startDate, endDate) => {
        const users = db.query("SELECT * FROM users").all();
        const leaderboard = users.map(user => {
            const activities = db.query(
                "SELECT * FROM activities WHERE user_id = ? AND date >= ? AND date <= ? AND verified = true"
            ).all(user.id, startDate, endDate);

            const totalMeters = activities.reduce((sum, act) => sum + act.meters, 0);

            // Group by day
            const daily = {};
            activities.forEach(act => {
                // Handle both ISO strings (T) and SQL strings (space) by just taking the first 10 chars (YYYY-MM-DD)
                const day = act.date ? act.date.substring(0, 10) : 'Unknown';
                daily[day] = (daily[day] || 0) + act.meters;
            });

            return {
                id: user.id,
                discord_nickname: user.discord_nickname,
                pledge: user.pledge,
                activities,
                totalMeters,
                daily
            };
        });

        // Calculate Club Totals
        const clubTotalMeters = leaderboard.reduce((sum, user) => sum + user.totalMeters, 0);
        const clubTotalPledge = leaderboard.reduce((sum, user) => sum + (user.pledge || 0), 0);

        // Calculate Club Daily Totals
        const clubDailyTotals = {};
        leaderboard.forEach(user => {
            Object.entries(user.daily).forEach(([date, meters]) => {
                clubDailyTotals[date] = (clubDailyTotals[date] || 0) + meters;
            });
        });

        return {
            leaderboard: leaderboard.sort((a, b) => b.totalMeters - a.totalMeters),
            clubTotalMeters,
            clubTotalPledge,
            clubDailyTotals
        };
    },
    verifyActivity: (id, method = 'man') => {
        return db.run("UPDATE activities SET verified = 1, verification_method = ? WHERE id = ?", [method, id]);
    },
    getUnverifiedActivities: () => {
        return db.query(`
            SELECT 
                a.id, 
                u.discord_username, 
                u.discord_nickname, 
                a.meters, 
                a.date, 
                a.type 
            FROM activities a
            JOIN users u ON a.user_id = u.id
            WHERE a.verified = 0 OR a.verified IS NULL
            ORDER BY a.date DESC
        `).all();
    },
    getUserTotals: () => {
        return db.query(`
            SELECT 
                u.discord_username, 
                u.discord_nickname, 
                u.pledge, 
                COALESCE(SUM(a.meters), 0) as total_meters 
            FROM users u
            LEFT JOIN activities a ON u.id = a.user_id AND a.verified = 1
            GROUP BY u.id
            ORDER BY total_meters DESC
        `).all();
    },
    getUnverifiedActivityByMeters: (userId, meters) => {
        return db.query(`
            SELECT * FROM activities 
            WHERE user_id = ? AND meters = ? AND (verified = 0 OR verified IS NULL)
            ORDER BY date DESC 
            LIMIT 1
        `).get(userId, meters);
    },
    deleteActivityById: (id) => {
        return db.run("DELETE FROM activities WHERE id = ?", [id]);
    },
    getActivitiesByUsername: (username) => {
        return db.query(`
            SELECT 
                a.id, 
                u.discord_username, 
                u.discord_nickname, 
                a.meters, 
                a.date, 
                a.type,
                a.verified,
                a.verification_method
            FROM activities a
            JOIN users u ON a.user_id = u.id
            WHERE u.discord_username = ? COLLATE NOCASE
            ORDER BY a.date DESC
        `).all(username);
    },
    addShowdown: (user1Id, user2Id) => {
        return db.run("INSERT INTO showdowns (user1_id, user2_id) VALUES (?, ?)", [user1Id, user2Id]);
    },
    getShowdownsData: (startDate, endDate) => {
        const showdowns = db.query("SELECT * FROM showdowns").all();
        return showdowns.map(s => {
            const user1 = db.query("SELECT id, discord_nickname, pledge FROM users WHERE id = ?").get(s.user1_id) || {};
            const user2 = db.query("SELECT id, discord_nickname, pledge FROM users WHERE id = ?").get(s.user2_id) || {};
            
            // Get meters for user 1
            const u1Activities = db.query("SELECT meters FROM activities WHERE user_id = ? AND date >= ? AND date <= ? AND verified = true").all(s.user1_id, startDate, endDate);
            const u1Meters = u1Activities.reduce((sum, act) => sum + act.meters, 0);

            // Get meters for user 2
            const u2Activities = db.query("SELECT meters FROM activities WHERE user_id = ? AND date >= ? AND date <= ? AND verified = true").all(s.user2_id, startDate, endDate);
            const u2Meters = u2Activities.reduce((sum, act) => sum + act.meters, 0);

            return {
                id: s.id,
                user1: { ...user1, totalMeters: u1Meters },
                user2: { ...user2, totalMeters: u2Meters }
            };
        });
    }
};
