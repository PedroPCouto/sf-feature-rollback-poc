public with sharing class ShipmentService {
    public static void markShipped(Set<Id> shipmentIds) {
        List<Shipment__c> shipments = [SELECT Id, Status__c FROM Shipment__c WHERE Id IN :shipmentIds];
        for (Shipment__c shipment : shipments) {
            shipment.Status__c = 'Shipped';
        }
        update shipments;
    }

    public static Decimal totalWeightKg(Set<Id> shipmentIds) {
        Decimal total = 0;
        for (Shipment__c shipment : [SELECT Weight_Kg__c FROM Shipment__c WHERE Id IN :shipmentIds]) {
            total += shipment.Weight_Kg__c == null ? 0 : shipment.Weight_Kg__c;
        }
        return total;
    }

    public static void markDelivered(Set<Id> shipmentIds) {
        List<Shipment__c> shipments = [SELECT Id FROM Shipment__c WHERE Id IN :shipmentIds];
        for (Shipment__c shipment : shipments) {
            shipment.Status__c = 'Delivered';
        }
        update shipments;
    }

    public static List<Shipment__c> findDelayed() {
        return [
            SELECT Id, Name, Expected_Delivery__c
            FROM Shipment__c
            WHERE Expected_Delivery__c < TODAY AND Status__c != 'Delivered'
        ];
    }
}
