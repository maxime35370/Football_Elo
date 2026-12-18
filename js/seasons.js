// seasons.js - Gestion des saisons

const SEASONS_STORAGE_KEY = 'footballEloSeasons';
const CURRENT_SEASON_KEY = 'footballEloCurrentSeason';

// Structure d'une saison
// {
//     name: "2024-2025",
//     startDate: "2024-08-01",
//     endDate: null, // null si en cours
//     isActive: true,
//     teamIds: [1, 2, 3, 5, 7], // IDs des équipes participantes
//     createdAt: "2024-08-01T00:00:00Z",
//     sanctions: [ { id, teamId, points: -1, statut: 'appel', motif: 'DNCG',
//                    decideLe: '2026-12-17', aPartirJournee: 18 } ]   // optionnel
// }

// Initialiser le système de saisons
function initializeSeasons() {
    const seasons = getStoredSeasons();

    if (seasons.length > 0) return;

    // Si Firebase est disponible et qu'on est en ligne, attendre la synchronisation
    // plutôt que d'écrire localement une saison par défaut bâtie sur des équipes par
    // défaut (8 équipes codées en dur), qui écrase ensuite les vraies données.
    // L'évènement `firebaseSyncComplete` (storage.js) déclenchera un fallback si Firebase n'a rien.
    if (typeof db !== 'undefined' && navigator.onLine && typeof firebaseService !== 'undefined') {
        console.log('⏳ Saisons : attente de la synchronisation Firebase avant création éventuelle d\'une saison par défaut');
        return;
    }

    createDefaultSeasonFromLocalTeams();
}

// Crée une saison "2025-2026" avec les équipes actuellement en local.
// Utilisé en fallback (hors ligne, ou si Firebase n'a aucune saison).
function createDefaultSeasonFromLocalTeams() {
    const teams = getStoredTeams();
    const allTeamIds = teams.map(t => t.id);

    const defaultSeason = {
        name: "2025-2026",
        startDate: new Date().toISOString().split('T')[0],
        endDate: null,
        isActive: true,
        teamIds: allTeamIds,
        createdAt: new Date().toISOString()
    };

    saveSeasons([defaultSeason]);
    setCurrentSeason("2025-2026");
    console.log(`✅ Saison par défaut créée : 2025-2026 avec ${allTeamIds.length} équipes locales`);
}

// Récupérer toutes les saisons
function getStoredSeasons() {
    try {
        const stored = localStorage.getItem(SEASONS_STORAGE_KEY);
        return stored ? JSON.parse(stored) : [];
    } catch (error) {
        console.error('Erreur récupération saisons:', error);
        return [];
    }
}

// Sauvegarder les saisons (local + Firebase en arrière-plan)
function saveSeasons(seasons) {
    try {
        localStorage.setItem(SEASONS_STORAGE_KEY, JSON.stringify(seasons));

        // Pousser également vers Firebase pour que les autres joueurs récupèrent la même configuration.
        if (typeof firebaseService !== 'undefined' && navigator.onLine) {
            firebaseService.saveSeasons(seasons).catch(err => {
                console.log('Erreur Firebase saveSeasons (saison conservée en local):', err);
            });
        }

        return true;
    } catch (error) {
        console.error('Erreur sauvegarde saisons:', error);
        return false;
    }
}

// Obtenir la saison en cours
function getCurrentSeason() {
    try {
        const current = localStorage.getItem(CURRENT_SEASON_KEY);
        if (current) {
            return current;
        }
        
        // Fallback : chercher la saison active
        const seasons = getStoredSeasons();
        const activeSeason = seasons.find(s => s.isActive);
        
        if (activeSeason) {
            setCurrentSeason(activeSeason.name);
            return activeSeason.name;
        }
        
        // Si aucune saison active, initialiser
        initializeSeasons();
        return "2025-2026";
        
    } catch (error) {
        console.error('Erreur getCurrentSeason:', error);
        return "2025-2026";
    }
}

// Définir la saison en cours
function setCurrentSeason(seasonName) {
    try {
        localStorage.setItem(CURRENT_SEASON_KEY, seasonName);
        
        // Mettre à jour le statut isActive de toutes les saisons
        const seasons = getStoredSeasons();
        seasons.forEach(season => {
            season.isActive = (season.name === seasonName);
        });
        saveSeasons(seasons);
        
        return true;
    } catch (error) {
        console.error('Erreur setCurrentSeason:', error);
        return false;
    }
}

// Créer une nouvelle saison
function createNewSeason(seasonName, resetElo = false, teamIds = []) {
    try {
        const seasons = getStoredSeasons();
        
        // Vérifier si la saison existe déjà
        if (seasons.some(s => s.name === seasonName)) {
            console.error('Cette saison existe déjà');
            return false;
        }
        
        // Si aucune équipe spécifiée, prendre toutes les équipes
        if (!teamIds || teamIds.length === 0) {
            const teams = getStoredTeams();
            teamIds = teams.map(t => t.id);
        }
        
        // Archiver la saison actuelle
        const currentSeasonName = getCurrentSeason();
        const currentSeason = seasons.find(s => s.name === currentSeasonName);
        if (currentSeason) {
            currentSeason.isActive = false;
            currentSeason.endDate = new Date().toISOString().split('T')[0];
        }
        
        // Reporter les Elo de fin de saison précédente comme Elo de départ
        // de la nouvelle saison. Sauf réinitialisation explicite, la nouvelle
        // saison rejouera donc ses matchs à partir de la force réelle des
        // équipes en fin de saison passée (1500 pour les promus).
        let startingElo = {};
        if (!resetElo && currentSeasonName) {
            startingElo = computeSeasonFinalElo(currentSeasonName);
            console.log(`📊 Elo de départ de "${seasonName}" reportés depuis "${currentSeasonName}" (${Object.keys(startingElo).length} équipes)`);
        }

        // Créer la nouvelle saison
        const newSeason = {
            name: seasonName,
            startDate: new Date().toISOString().split('T')[0],
            endDate: null,
            isActive: true,
            teamIds: teamIds, // Équipes participantes
            startingElo: startingElo, // Elo de départ reporté de la saison précédente
            createdAt: new Date().toISOString()
        };
        
        seasons.push(newSeason);
        saveSeasons(seasons);
        setCurrentSeason(seasonName);
        
        // Gérer le reset Elo si demandé
        if (resetElo) {
            resetTeamsElo();
        }
        
        console.log(`✅ Nouvelle saison créée : ${seasonName} avec ${teamIds.length} équipes`);
        return true;
        
    } catch (error) {
        console.error('Erreur createNewSeason:', error);
        return false;
    }
}

// Reset les Elo de toutes les équipes à 1500
function resetTeamsElo() {
    try {
        const teams = getStoredTeams();
        teams.forEach(team => {
            team.eloRating = 1500;
        });
        saveTeams(teams);
        console.log('✅ Ratings Elo remis à 1500');
        return true;
    } catch (error) {
        console.error('Erreur resetTeamsElo:', error);
        return false;
    }
}

// Obtenir l'Elo de départ d'une saison (report de la saison précédente).
// Retourne { idÉquipe: rating } ; {} si la saison démarre à 1500 partout
// (première saison, ou nouvelle saison créée avec réinitialisation des Elo).
function getSeasonStartingElo(seasonName) {
    const seasons = getStoredSeasons();
    const season = seasons.find(s => s.name === seasonName);
    return (season && season.startingElo) ? season.startingElo : {};
}

// Calculer l'Elo final d'une saison en rejouant tous ses matchs à partir
// de son propre Elo de départ. Sert à figer le point de départ de la
// saison suivante au moment de sa création.
function computeSeasonFinalElo(seasonName) {
    if (typeof EloSystem === 'undefined' || !EloSystem.recalculateAllEloRatings) {
        console.warn('EloSystem indisponible : Elo de fin de saison non reporté');
        return {};
    }

    const teams = getTeamsBySeason(seasonName);
    const matches = getMatchesBySeason(seasonName).filter(m => m.finalScore);
    if (matches.length === 0) {
        console.warn(`⚠️ Report Elo : aucun match joué chargé pour "${seasonName}" — les équipes repartiraient à 1500.`);
    }
    const baseline = getSeasonStartingElo(seasonName);

    const finalTeams = EloSystem.recalculateAllEloRatings(teams, matches, baseline);

    const eloMap = {};
    finalTeams.forEach(team => {
        eloMap[team.id] = Math.round(team.eloRating);
    });
    return eloMap;
}

// Obtenir les matchs d'une saison spécifique
function getMatchesBySeason(seasonName) {
    const allMatches = getStoredMatches();
    return allMatches.filter(match => match.season === seasonName);
}

// Obtenir toutes les saisons triées (plus récente en premier)
function getSeasonsOrderedByDate() {
    const seasons = getStoredSeasons();
    return seasons.sort((a, b) => {
        return new Date(b.startDate) - new Date(a.startDate);
    });
}

// Obtenir les saisons archivées (non actives)
function getArchivedSeasons() {
    const seasons = getStoredSeasons();
    return seasons.filter(s => !s.isActive).sort((a, b) => {
        return new Date(b.startDate) - new Date(a.startDate);
    });
}

// Obtenir des statistiques pour une saison
function getSeasonStats(seasonName) {
    const matches = getMatchesBySeason(seasonName);
    
    const totalGoals = matches.reduce((sum, match) => {
        return sum + match.finalScore.home + match.finalScore.away;
    }, 0);
    
    const avgGoalsPerMatch = matches.length > 0 
        ? (totalGoals / matches.length).toFixed(2) 
        : 0;
    
    return {
        totalMatches: matches.length,
        totalGoals: totalGoals,
        avgGoalsPerMatch: avgGoalsPerMatch
    };
}

// Vérifier si un match appartient à la saison en cours
function isMatchInCurrentSeason(match) {
    return match.season === getCurrentSeason();
}

// Obtenir les équipes d'une saison spécifique
function getTeamsBySeason(seasonName) {
    const seasons = getStoredSeasons();
    const season = seasons.find(s => s.name === seasonName);
    
    if (!season || !season.teamIds) {
        // Fallback : retourner toutes les équipes
        return getStoredTeams();
    }
    
    const allTeams = getStoredTeams();
    return allTeams.filter(team => season.teamIds.includes(team.id));
}

// Obtenir les équipes de la saison en cours
function getCurrentSeasonTeams() {
    const currentSeason = getCurrentSeason();
    return getTeamsBySeason(currentSeason);
}

// Supprimer une saison (et tous ses matchs)
function deleteSeason(seasonName) {
    try {
        // Vérifier qu'on ne supprime pas la saison active
        if (seasonName === getCurrentSeason()) {
            console.error('Impossible de supprimer la saison active');
            return false;
        }
        
        // Supprimer la saison
        const seasons = getStoredSeasons();
        const filteredSeasons = seasons.filter(s => s.name !== seasonName);
        saveSeasons(filteredSeasons);
        
        // Supprimer tous les matchs de cette saison
        const allMatches = getStoredMatches();
        const filteredMatches = allMatches.filter(m => m.season !== seasonName);
        localStorage.setItem('footballEloMatches', JSON.stringify(filteredMatches));
        
        // Synchroniser avec Firebase si disponible
        if (typeof firebaseService !== 'undefined') {
            filteredMatches.forEach(match => {
                firebaseService.saveMatch(match);
            });
        }
        
        console.log(`✅ Saison "${seasonName}" supprimée avec ${allMatches.length - filteredMatches.length} matchs`);
        return true;
        
    } catch (error) {
        console.error('Erreur deleteSeason:', error);
        return false;
    }
}

// Modifier une saison
function updateSeason(seasonName, updates) {
    try {
        const seasons = getStoredSeasons();
        const seasonIndex = seasons.findIndex(s => s.name === seasonName);
        
        if (seasonIndex === -1) {
            console.error('Saison introuvable');
            return false;
        }
        
        // Appliquer les mises à jour
        seasons[seasonIndex] = {
            ...seasons[seasonIndex],
            ...updates
        };
        
        saveSeasons(seasons);
        console.log(`✅ Saison "${seasonName}" mise à jour`);
        return true;
        
    } catch (error) {
        console.error('Erreur updateSeason:', error);
        return false;
    }
}

// Initialiser automatiquement au chargement
if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', function() {
        initializeSeasons();
        console.log('🗓️ Système de saisons initialisé');
        console.log('📅 Saison en cours :', getCurrentSeason());
    });

    // Après une synchronisation Firebase, vérifier l'état des saisons.
    // - Si Firebase a fourni des saisons : elles ont déjà été écrites en localStorage par storage.js.
    // - Sinon, créer une saison par défaut à partir des équipes désormais disponibles.
    document.addEventListener('firebaseSyncComplete', function(e) {
        const seasons = getStoredSeasons();
        if (seasons.length === 0) {
            console.log('🆕 Firebase ne contient aucune saison — création de la saison par défaut');
            createDefaultSeasonFromLocalTeams();
        } else {
            console.log(`✅ ${seasons.length} saison(s) synchronisée(s) depuis Firebase`);
        }
    });
}

// ===============================
// SANCTIONS (retraits de points, ex. DNCG)
// ===============================
// Stockées dans la saison (season.sanctions), donc synchronisées avec Firebase
// comme le reste des saisons. Elles ne modifient QUE le classement officiel
// (points) — jamais l'Elo, les stats ni les résultats des matchs.
//
// statut :
//   'ferme'  → compté dans le classement
//   'appel'  → affiché (« −1 en appel ») mais PAS compté tant que l'appel court
//   'sursis' → affiché mais pas compté
//   'annule' → ignoré
//
// Utilisation (console) :
//   await addSanction({ team: 'OM', points: -1, statut: 'appel', motif: 'DNCG' })
//   await setSanctionStatus('<id>', 'ferme')      // appel perdu : le point est retiré
//   await setSanctionStatus('<id>', 'annule')     // appel gagné
//   listSanctions()
const SANCTION_COUNTED = ['ferme'];
const SANCTION_PENDING = ['appel', 'sursis'];

function getSeasonSanctions(seasonName) {
    const season = getStoredSeasons().find(s => s.name === (seasonName || getCurrentSeason()));
    return (season && Array.isArray(season.sanctions)) ? season.sanctions : [];
}

// Points retirés (négatif) comptés dans le classement jusqu'à une journée.
// upToMatchDay vide = classement actuel. Une sanction ne s'applique aux vues
// « jusqu'à la journée N » que si N ≥ sa journée d'effet (l'historique d'avant
// la décision reste inchangé).
function getSanctionPoints(teamId, seasonName, upToMatchDay) {
    return getSeasonSanctions(seasonName)
        .filter(x => String(x.teamId) === String(teamId) && SANCTION_COUNTED.includes(x.statut))
        .filter(x => !upToMatchDay || upToMatchDay >= (x.aPartirJournee || 0))
        .reduce((n, x) => n + (Number(x.points) || 0), 0);
}

// Sanctions affichées mais non comptées (appel en cours, sursis)
function getPendingSanctions(teamId, seasonName) {
    return getSeasonSanctions(seasonName)
        .filter(x => String(x.teamId) === String(teamId) && SANCTION_PENDING.includes(x.statut));
}

// Dernière journée jouée AVANT une date + 1 = première journée où la sanction compte
function sanctionEffectiveMatchDay(seasonName, decideLe) {
    const matches = (typeof getStoredMatches === 'function' ? getStoredMatches() : [])
        .filter(m => m.season === seasonName && m.finalScore && m.date && String(m.date).split('T')[0] <= decideLe);
    const last = matches.reduce((mx, m) => Math.max(mx, parseInt(m.matchDay) || 0), 0);
    return last + 1;
}

// Sauvegarde locale + Firebase, en vérifiant le résultat Firebase (saveSeasons ne
// lève pas d'erreur en cas de refus : il renvoie false). Écrire dans seasons/list
// exige d'être connecté en admin : sinon « Missing or insufficient permissions »
// et la sanction ne resterait que dans CE navigateur.
async function _persistSeasons(seasons) {
    try {
        localStorage.setItem(SEASONS_STORAGE_KEY, JSON.stringify(seasons));
    } catch (e) {
        console.error('❌ Sauvegarde locale impossible :', e.message);
        return false;
    }
    if (typeof firebaseService === 'undefined' || !navigator.onLine) {
        console.warn('⚠️ Hors ligne ou Firebase absent : enregistré dans ce navigateur seulement.');
        return false;
    }
    const ok = await firebaseService.saveSeasons(seasons);
    if (ok) {
        console.log('☁️ Synchronisé avec Firebase : visible par tous les visiteurs.');
    } else {
        console.warn('⚠️ NON synchronisé avec Firebase (permissions refusées). La sanction n\'existe que dans CE navigateur. ' +
            'Relance la commande depuis une page admin connectée (pages/admin/teams-manager.html).');
    }
    return ok;
}

// Ajoute une sanction. team = nom court (« OM ») OU teamId.
async function addSanction(opts) {
    const o = Object.assign({ points: -1, statut: 'appel', motif: 'DNCG', season: null, decideLe: null, aPartirJournee: null }, opts || {});
    const seasonName = o.season || getCurrentSeason();

    // Repartir de la version Firebase pour ne pas écraser une modification récente
    if (typeof firebaseService !== 'undefined' && navigator.onLine) {
        try {
            const fresh = await firebaseService.getSeasons();
            if (Array.isArray(fresh) && fresh.length > 0) localStorage.setItem(SEASONS_STORAGE_KEY, JSON.stringify(fresh));
        } catch (e) { console.warn('⚠️ Saisons Firebase non relues :', e.message); }
    }

    const seasons = getStoredSeasons();
    const season = seasons.find(s => s.name === seasonName);
    if (!season) { console.error(`❌ Saison "${seasonName}" introuvable`); return null; }

    let teamId = o.teamId;
    if (teamId == null && o.team != null) {
        const t = getStoredTeams().find(x => x.shortName === o.team || x.name === o.team || String(x.id) === String(o.team));
        if (!t) { console.error(`❌ Équipe "${o.team}" introuvable`); return null; }
        teamId = t.id;
    }
    if (teamId == null) { console.error('❌ Précise team: "OM" (ou teamId)'); return null; }
    if (!['ferme', 'appel', 'sursis', 'annule'].includes(o.statut)) { console.error('❌ statut : ferme | appel | sursis | annule'); return null; }

    const decideLe = o.decideLe || new Date().toISOString().split('T')[0];
    const sanction = {
        id: 's_' + Date.now(),
        teamId,
        points: -Math.abs(Number(o.points) || 0),
        statut: o.statut,
        motif: o.motif,
        decideLe,
        aPartirJournee: o.aPartirJournee != null ? o.aPartirJournee : sanctionEffectiveMatchDay(seasonName, decideLe),
        createdAt: new Date().toISOString()
    };
    season.sanctions = (season.sanctions || []).concat(sanction);
    const synced = await _persistSeasons(seasons);
    sanction.synchronisee = synced;
    console.log(`⚖️ Sanction enregistrée : ${sanction.points} pt (${sanction.statut}) — ${o.team || teamId}, ${sanction.motif}, à compter de la J${sanction.aPartirJournee}. id = ${sanction.id}`);
    return sanction;
}

async function setSanctionStatus(id, statut, seasonName) {
    if (!['ferme', 'appel', 'sursis', 'annule'].includes(statut)) { console.error('❌ statut : ferme | appel | sursis | annule'); return false; }
    const seasons = getStoredSeasons();
    const season = seasons.find(s => s.name === (seasonName || getCurrentSeason()));
    const sanction = season && (season.sanctions || []).find(x => x.id === id);
    if (!sanction) { console.error(`❌ Sanction "${id}" introuvable`); return false; }
    sanction.statut = statut;
    sanction.updatedAt = new Date().toISOString();
    const synced = await _persistSeasons(seasons);
    console.log(`⚖️ Sanction ${id} → ${statut}${synced ? '' : ' (non synchronisée)'}`);
    return true;
}

function listSanctions(seasonName) {
    const rows = getSeasonSanctions(seasonName).map(x => {
        const t = getStoredTeams().find(tt => String(tt.id) === String(x.teamId));
        return { id: x.id, équipe: t ? t.shortName : x.teamId, points: x.points, statut: x.statut, motif: x.motif, décidéLe: x.decideLe, àPartirJournée: x.aPartirJournee };
    });
    console.table(rows);
    return rows;
}
