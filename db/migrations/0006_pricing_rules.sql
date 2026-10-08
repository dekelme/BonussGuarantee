ALTER TABLE facilities ADD COLUMN pricingRules TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(pricingRules));
ALTER TABLE facilities ADD COLUMN pricingBasis INTEGER NOT NULL DEFAULT 365 CHECK(pricingBasis IN (365,366));
ALTER TABLE facilities ADD COLUMN utilizationTiming TEXT NOT NULL DEFAULT 'after' CHECK(utilizationTiming IN ('before','after'));
