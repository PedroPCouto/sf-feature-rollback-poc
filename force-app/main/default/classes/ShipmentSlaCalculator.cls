public with sharing class ShipmentSlaCalculator {
    public static Integer slaDays(String priority) {
        switch on priority {
            when 'High' {
                return 1;
            }
            when 'Medium' {
                return 3;
            }
            when else {
                return 5;
            }
        }
    }
}
