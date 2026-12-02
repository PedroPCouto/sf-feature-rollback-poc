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
    static void assignTrackingNumberNormalizesValue() {
        Shipment__c shipment = new Shipment__c(Name = 'S-2');
        insert shipment;

        ShipmentService.assignTrackingNumber(shipment.Id, '  1z999aa1 ');

        Assert.areEqual('1Z999AA1', [SELECT Tracking_Number__c FROM Shipment__c WHERE Id = :shipment.Id].Tracking_Number__c);
    }

    @IsTest
    static void assignTrackingNumberRejectsBlank() {
        Shipment__c shipment = new Shipment__c(Name = 'S-3');
        insert shipment;

        try {
            ShipmentService.assignTrackingNumber(shipment.Id, ' ');
            Assert.fail('Expected IllegalArgumentException');
        } catch (IllegalArgumentException e) {
            Assert.isTrue(e.getMessage().contains('required'));
        }
    }

    @IsTest
    static void getSlaDaysUsesPriority() {
        Shipment__c shipment = new Shipment__c(Name = 'S-4', Priority__c = 'High');
        insert shipment;

        Assert.areEqual(1, ShipmentService.getSlaDays(shipment.Id));
    }
}
