ALTER TABLE requests ADD COLUMN additionalBeneficiaryIds TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(additionalBeneficiaryIds) AND json_type(additionalBeneficiaryIds)='array' AND json_array_length(additionalBeneficiaryIds)<=2);
DROP VIEW guarantee_contract_terms;
CREATE VIEW guarantee_contract_terms AS
SELECT requestId,
 CASE WHEN json_array_length(additionalBeneficiaryIds)>0
   THEN json_set(termsJson,'$.additionalBeneficiaryIds',json(additionalBeneficiaryIds))
   ELSE termsJson END termsJson
FROM (
 SELECT r.id requestId,r.additionalBeneficiaryIds,json_object(
 'companyId',r.companyId,'beneficiaryId',r.beneficiaryId,'guarantorId',r.guarantorId,'facilityId',r.facilityId,
 'type',r.type,'principalMinor',r.principalMinor,'startsOn',r.startsOn,'endsOn',r.endsOn,
 'releaseOn',r.releaseOn,'claimDays',r.claimDays,'currency',r.currency,'contractNumber',r.contractNumber,
 'fronterId',r.fronterId,'pricing',r.pricing,
 'indexation',(SELECT json_group_array(json_object('weightBps',weightBps,'baseValueId',baseValueId)) FROM
   (SELECT weightBps,baseValueId FROM index_components WHERE requestId=r.id ORDER BY COALESCE(baseValueId,''),weightBps))
 ) termsJson FROM requests r
);
