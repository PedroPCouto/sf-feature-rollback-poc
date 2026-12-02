public with sharing class ShipmentService {
    public static void markShipped(Set<Id> shipmentIds) {
        List<Shipment__c> shipments = [SELECT Id, Status__c FROM Shipment__c WHERE Id IN :shipmentIds];
        for (Shipment__c shipment : shipments) {
            shipment.Status__c = 'Shipped';
        }
        update shipments;
    }
}
