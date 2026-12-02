public with sharing class ShippingCostCalculator {
    public static final Decimal BASE_FEE = 5.00;
    public static final Decimal PRICE_PER_KG = 1.20;

    public static Decimal costFor(Shipment__c shipment) {
        Decimal weight = shipment.Weight_Kg__c == null ? 0 : shipment.Weight_Kg__c;
        Decimal cost = BASE_FEE + weight * PRICE_PER_KG;
        return cost.setScale(2);
    }
}
