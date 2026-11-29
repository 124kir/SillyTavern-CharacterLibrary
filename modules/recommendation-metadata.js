
import CoreAPI from './core-api.js';
import { createRecommendationIndex } from './recommendation-ranking.js';

const buildIndex = createRecommendationIndex();

export async function indexLibraryForRecommendations(characters, signal) {
    const cards = [];
    for (let i = 0; i < characters.length; i += 300) {
        signal?.throwIfAborted();
        for (const char of characters.slice(i, i + 300)) {
            const str = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
            cards.push({
                id: char.avatar,
                name: str(CoreAPI.getCharacterName(char), 260),
                creator: str(char.data?.creator || char.creator, 160),
                tags: CoreAPI.getCharacterTags(char).filter(value => typeof value === 'string').slice(0, 40).map(tag => tag.slice(0, 120)),
                tagline: str(char._lowerTagline || CoreAPI.getDisplayTagline(char), 400),
                description: str(char.data?.description ?? char.description ?? char._recommendationDescription, 400).replace(/<[^>]*>/g, ' '),
                favorite: [true, 'true', 1].includes(char.fav) || [true, 'true', 1].includes(char.data?.fav),
            });
        }
        if (i + 300 < characters.length) await new Promise(resolve => setTimeout(resolve, 0));
    }
    return buildIndex(cards, signal);
}
