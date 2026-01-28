// Render.com Web Server - Handles Roblox Group Player Removal
// This Express.js server receives requests from Roblox and removes players from groups

const express = require('express');
const axios = require('axios');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());

// Configuration from environment variables
const ROBLOX_COOKIE = process.env.ROBLOX_COOKIE; // Your .ROBLOSECURITY cookie
const API_KEY = process.env.API_KEY; // Secret key to authenticate requests from Roblox
const ALLOWED_GROUP_IDS = process.env.ALLOWED_GROUP_IDS?.split(',').map(Number) || [];

// Validate configuration on startup
if (!ROBLOX_COOKIE) {
    console.error('ERROR: ROBLOX_COOKIE environment variable not set!');
    process.exit(1);
}

if (!API_KEY) {
    console.error('ERROR: API_KEY environment variable not set!');
    process.exit(1);
}

if (ALLOWED_GROUP_IDS.length === 0) {
    console.warn('WARNING: ALLOWED_GROUP_IDS not configured. All groups will be allowed (not recommended).');
}

// Middleware to verify API key
function verifyApiKey(req, res, next) {
    const authHeader = req.headers.authorization;
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
            success: false,
            error: 'Missing or invalid Authorization header'
        });
    }
    
    const token = authHeader.substring(7);
    
    if (token !== API_KEY) {
        console.warn(`Unauthorized access attempt with token: ${token.substring(0, 10)}...`);
        return res.status(401).json({
            success: false,
            error: 'Invalid API key'
        });
    }
    
    next();
}

// Get CSRF token from Roblox
async function getCsrfToken() {
    try {
        const response = await axios.post('https://auth.roblox.com/v2/logout', {}, {
            headers: {
                Cookie: `.ROBLOSECURITY=${ROBLOX_COOKIE}`
            },
            validateStatus: () => true
        });
        
        return response.headers['x-csrf-token'];
    } catch (error) {
        console.error('Error getting CSRF token:', error.message);
        throw new Error('Failed to obtain CSRF token');
    }
}

// Get player's current rank in group
async function getPlayerRankInGroup(groupId, userId) {
    try {
        const response = await axios.get(
            `https://groups.roblox.com/v2/users/${userId}/groups/roles`,
            {
                headers: {
                    Cookie: `.ROBLOSECURITY=${ROBLOX_COOKIE}`
                }
            }
        );
        
        const groupData = response.data.data.find(g => g.group.id === groupId);
        return groupData ? groupData.role.rank : 0;
    } catch (error) {
        console.error('Error getting player rank:', error.message);
        return 0;
    }
}

// Remove player from group
async function removePlayerFromGroup(groupId, userId) {
    try {
        const csrfToken = await getCsrfToken();
        
        const response = await axios.delete(
            `https://groups.roblox.com/v1/groups/${groupId}/users/${userId}`,
            {
                headers: {
                    Cookie: `.ROBLOSECURITY=${ROBLOX_COOKIE}`,
                    'X-CSRF-TOKEN': csrfToken,
                    'Content-Type': 'application/json'
                }
            }
        );
        
        return response.status === 200;
    } catch (error) {
        if (error.response) {
            console.error('Roblox API error:', error.response.status, error.response.data);
            throw new Error(`Roblox API error: ${error.response.data?.errors?.[0]?.message || 'Unknown error'}`);
        }
        throw error;
    }
}

// Health check endpoint
app.get('/', (req, res) => {
    res.json({
        status: 'online',
        service: 'Roblox Group Moderation API',
        timestamp: new Date().toISOString()
    });
});

// Fire player endpoint
app.post('/fire-player', verifyApiKey, async (req, res) => {
    try {
        const { groupId, userId, moderator, moderatorId } = req.body;
        
        // Validate inputs
        if (!groupId || !userId) {
            return res.status(400).json({
                success: false,
                error: 'Missing required fields: groupId and userId'
            });
        }
        
        // Validate group ID is allowed
        if (ALLOWED_GROUP_IDS.length > 0 && !ALLOWED_GROUP_IDS.includes(groupId)) {
            console.warn(`Attempt to fire from unauthorized group ${groupId}`);
            return res.status(403).json({
                success: false,
                error: 'Group ID not authorized'
            });
        }
        
        // Check if player is actually in the group
        const playerRank = await getPlayerRankInGroup(groupId, userId);
        
        if (playerRank === 0) {
            return res.status(400).json({
                success: false,
                error: 'Player is not in the group'
            });
        }
        
        // Additional security: prevent removal of high-ranking members
        // You can customize this threshold
        const MAX_REMOVABLE_RANK = 250; // Don't allow removal of rank 250+
        if (playerRank >= MAX_REMOVABLE_RANK) {
            console.warn(`Attempt to fire high-ranking member (rank ${playerRank})`);
            return res.status(403).json({
                success: false,
                error: 'Cannot remove high-ranking group members via this API'
            });
        }
        
        // Remove player from group
        const removed = await removePlayerFromGroup(groupId, userId);
        
        if (removed) {
            console.log(`Successfully removed user ${userId} from group ${groupId} (by ${moderator || 'unknown'})`);
            
            return res.json({
                success: true,
                message: 'Player removed from group successfully',
                data: {
                    groupId,
                    userId,
                    previousRank: playerRank,
                    moderator,
                    timestamp: new Date().toISOString()
                }
            });
        } else {
            throw new Error('Failed to remove player from group');
        }
        
    } catch (error) {
        console.error('Error in /fire-player:', error.message);
        
        return res.status(500).json({
            success: false,
            error: error.message || 'Internal server error'
        });
    }
});

// Error handling middleware
app.use((err, req, res, next) => {
    console.error('Unhandled error:', err);
    res.status(500).json({
        success: false,
        error: 'Internal server error'
    });
});

// Start server
app.listen(PORT, () => {
    console.log(`🚀 Roblox Group Moderation API running on port ${PORT}`);
    console.log(`📋 Allowed Group IDs: ${ALLOWED_GROUP_IDS.join(', ') || 'All (Warning: Configure this!)'}`);
    console.log(`✅ Server ready to accept requests`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
    console.log('SIGTERM received, shutting down gracefully...');
    process.exit(0);
});
