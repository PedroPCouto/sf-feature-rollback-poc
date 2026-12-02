@IsTest
private class ShippingCostCalculatorTest {
    @IsTest
    static void costIsBaseFeePlusWeight() {
        Shipment__c shipment = new Shipment__c(Name = 'C-1', Weight_Kg__c = 10);
        Assert.areEqual(17.00, ShippingCostCalculator.costFor(shipment));
    }

    @IsTest
    static void expressAddsSurcharge() {
        Shipment__c shipment = new Shipment__c(Name = 'C-2', Weight_Kg__c = 10, Express__c = true);
        Assert.areEqual(32.00, ShippingCostCalculator.costFor(shipment));
    }
}
