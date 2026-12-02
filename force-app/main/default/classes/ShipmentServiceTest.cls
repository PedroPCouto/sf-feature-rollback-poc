@IsTest
private class ShipmentServiceTest {
    @IsTest
    static void markShippedSetsStatus() {
        Shipment__c shipment = new Shipment__c(Name = 'S-1', Status__c = 'New');
        insert shipment;

        Test.startTest();
        ShipmentService.markShipped(new Set<Id>{ shipment.Id });
        Test.stopTest();

        Assert.areEqual('Shipped', [SELECT Status__c FROM Shipment__c WHERE Id = :shipment.Id].Status__c);
    }

    @IsTest
    static void getSlaDaysUsesPriority() {
        Shipment__c shipment = new Shipment__c(Name = 'S-4', Priority__c = 'High');
        insert shipment;

        Assert.areEqual(1, ShipmentService.getSlaDays(shipment.Id));
    }
}
