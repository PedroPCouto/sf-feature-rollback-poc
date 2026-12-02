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
    static void totalWeightSumsShipments() {
        Shipment__c a = new Shipment__c(Name = 'W-1', Weight_Kg__c = 2.5);
        Shipment__c b = new Shipment__c(Name = 'W-2', Weight_Kg__c = 4);
        insert new List<Shipment__c>{ a, b };

        Assert.areEqual(6.5, ShipmentService.totalWeightKg(new Set<Id>{ a.Id, b.Id }));
    }

    @IsTest
    static void markDeliveredSetsStatus() {
        Shipment__c shipment = new Shipment__c(Name = 'D-1', Status__c = 'Shipped');
        insert shipment;

        ShipmentService.markDelivered(new Set<Id>{ shipment.Id });

        Assert.areEqual('Delivered', [SELECT Status__c FROM Shipment__c WHERE Id = :shipment.Id].Status__c);
    }

    @IsTest
    static void findDelayedReturnsLateShipments() {
        insert new List<Shipment__c>{
            new Shipment__c(Name = 'L-1', Status__c = 'Shipped', Expected_Delivery__c = Date.today().addDays(-2)),
            new Shipment__c(Name = 'L-2', Status__c = 'Shipped', Expected_Delivery__c = Date.today().addDays(3))
        };

        List<Shipment__c> delayed = ShipmentService.findDelayed();

        Assert.areEqual(1, delayed.size());
        Assert.areEqual('L-1', delayed[0].Name);
    }
}
